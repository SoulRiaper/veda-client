import Model from '../Model.js';
import Subscription from '../Subscription.js';
import PropertyComponent from './PropertyComponent.js';
import RelationComponent from './RelationComponent.js';
import LoopComponent from './LoopComponent.js';
import IfComponent from './IfComponent.js';
import ExpressionParser from './ExpressionParser.js';
import {effect, untrack} from '../Effect.js';
import {reactive, toRaw} from '../Reactive.js';
import {createContextProxy} from './contextLookup.js';
import {
  applyDefaults, attributeNameFor, createPropsView, getPropsSchema,
  normalizePropValue, schemaAttributeNames,
} from '../view/props.js';

// ============================================================================
// CONSTANTS
// ============================================================================

const MAX_TREE_DEPTH = 20;
const METHOD_NAME_RE = /^(?:this\.)?([A-Za-z_$][\w$]*)$/;
const EXPR_REGEX = /\{([^}]+)\}/g;
const HTML_ESCAPE_MAP = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  "'": '&#39;', '/': '&#x2F;', '\\': '&#x5C;', '`': '&#x60;',
};
const HTML_ESCAPE_REGEX = /[&<>"'/\\`]/g;
const SAFE_EXPR_REGEX = /\{[^}]*\}/g;
const LAYOUT_TRANSPARENT_TAGS = new Set([
  'veda-if', 'veda-loop', 'veda-context', 'veda-slot', 'veda-place',
]);
const componentInstances = new WeakSet();

function isComponentInstance(obj) {
  if (obj == null) return false;
  return componentInstances.has(toRaw(obj)) || componentInstances.has(obj);
}

function rawFunction(obj, name) {
  if (obj == null || typeof name !== 'string') return undefined;
  const raw = toRaw(obj);
  if (raw && typeof raw[name] === 'function') return raw[name];
  if (typeof obj[name] === 'function') return obj[name];
  return undefined;
}

function* protoChain(start) {
  const seen = new Set();
  let obj = start;
  for (let i = 0; obj && i < MAX_TREE_DEPTH; i++) {
    if (seen.has(obj)) break;
    seen.add(obj);
    yield obj;
    const raw = toRaw(obj);
    if (raw && raw !== obj && !seen.has(raw)) {
      seen.add(raw);
      yield raw;
    }
    const nextRaw = raw ? Object.getPrototypeOf(raw) : null;
    const nextObj = Object.getPrototypeOf(obj);
    obj = (nextRaw && nextRaw !== Object.prototype) ? nextRaw : nextObj;
    if (obj === Object.prototype) break;
  }
}

function findOwnedFunction(start, name) {
  let fallback = null;
  for (const obj of protoChain(start)) {
    const fn = rawFunction(obj, name);
    if (typeof fn !== 'function') continue;
    const raw = toRaw(obj);
    if (isComponentInstance(raw)) return {fn: rawFunction(raw, name) || fn, owner: raw};
    if (isComponentInstance(obj)) return {fn, owner: obj};
    if (!fallback && raw && Object.prototype.hasOwnProperty.call(raw, name)) {
      fallback = {fn, owner: raw};
    }
  }
  return fallback;
}

function resolveOwnedFromExpr(expr, evalContext) {
  const methodMatch = expr.match(METHOD_NAME_RE);
  if (methodMatch) return findOwnedFunction(evalContext, methodMatch[1]);
  const result = ExpressionParser.evaluate(expr, evalContext, true);
  if (!result || typeof result.value !== 'function') return null;
  const key = expr.split(/[?.]/).filter(Boolean).pop();
  const ctx = result.context;
  const rawOwner = toRaw(ctx);
  if (isComponentInstance(rawOwner)) {
    return {fn: rawFunction(rawOwner, key) || result.value, owner: rawOwner};
  }
  if (isComponentInstance(ctx)) {
    return {fn: rawFunction(ctx, key) || result.value, owner: ctx};
  }
  return {fn: rawFunction(ctx, key) || result.value, owner: ctx};
}

function bindOwned(fn, owner) {
  if (typeof fn !== 'function' || !owner) return fn;
  return fn.bind(owner);
}

function assignExprPath(context, expr, value) {
  let path = expr.trim();
  if (path === 'this') return;
  if (path.startsWith('this.')) path = path.slice(5);
  path = path.replace(/\?\./g, '.');
  const parts = path.split('.').filter(Boolean);
  let obj = context;
  for (let i = 0; i < parts.length - 1; i++) {
    obj = obj?.[parts[i]];
    if (obj == null) return;
  }
  const last = parts[parts.length - 1];
  if (obj && last) obj[last] = value;
}

// ============================================================================
// TEMPLATE ENGINE (html, raw, safe)
// ============================================================================

const marker = Date.now();
const re = new RegExp(`^${marker}`);

export function raw (strings, ...values) {
  let result = '';
  for (let i = 0; i < strings.length; i++) {
    let value = values[i] ?? '';
    if (Array.isArray(value)) value = value.join(' ');
    result += strings[i] + value;
  }
  return marker + result.trimEnd();
}

export function html (strings, ...values) {
  let result = '';
  for (let i = 0; i < strings.length; i++) {
    let value = values[i] ?? '';
    if (Array.isArray(value)) {
      value = value.map(v => re.test(v) ? v : safe(v)).join(' ');
    } else {
      value = re.test(value) ? value : safe(value);
    }
    result += strings[i] + value;
  }
  return marker + result.trimEnd();
}

export function safe (value) {
  if (Array.isArray(value)) return value.map(safe);
  if (typeof value !== 'string' && !(value instanceof String)) return value;
  return value
    .replace(HTML_ESCAPE_REGEX, char => HTML_ESCAPE_MAP[char])
    .replace(SAFE_EXPR_REGEX, '');
}

// ============================================================================
// EXPRESSION HELPERS
// ============================================================================

function evalExpr(code, context) {
  return ExpressionParser.evaluateAuto(code.trim(), context);
}

function sanitizeExpressionResult(value) {
  if (value == null) return '';
  return String(value);
}

// ============================================================================
// COMPONENT CLASS
// ============================================================================

export default function Component (ElementClass = HTMLElement, ModelClass = Model) {
  return class ComponentClass extends ElementClass {
    static tag = 'veda-component';
    static toString () { return this.tag; }

    // ---------- Private Fields ----------
    #resolveRendered;
    #childrenRendered = [];
    #deferredRendered = null;
    #resolveDeferredFn = null;
    #effects = [];
    #renderEffects = [];
    #eventListeners = [];
    #isReactive = false;
    #holdsSubscription = false;
    #propsSchema = null;
    #propSnapshot = null;
    #controllers = [];
    template;

    // ---------- Constructor & Lifecycle ----------
    constructor() {
      super();
      componentInstances.add(this);
      const componentRef = new WeakRef(this);
      this.state = reactive({}, {
        onSet: () => {
          if (typeof window !== 'undefined' && window.__VEDA_DEVTOOLS_HOOK__) {
            const c = componentRef.deref();
            // untrack prevents extractComponentState reads from registering
            // spurious reactive dependencies on the currently running effect
            if (c) untrack(() => window.__VEDA_DEVTOOLS_HOOK__.trackComponentStateChange(c));
          }
        }
      });
      this.#isReactive = true;
      this.refs = {};
      this.context = createContextProxy(this);
      const schema = getPropsSchema(this.constructor);
      if (schema) {
        this.#propsSchema = schema;
        applyDefaults(schema, this.state);
        this.props = createPropsView(this, schema);
      }
      this.rendered = new Promise((resolve) => { this.#resolveRendered = resolve; });
    }

    renderedCallback () {}

    async #setRendered() {
      if (this.#deferredRendered) {
        await this.#deferredRendered;
        this.#deferredRendered = null;
      }
      await Promise.all(this.#childrenRendered);
      this.#resolveRendered?.();
      this.renderedCallback();
    }

    async connectedCallback () {
      try {
        if (LAYOUT_TRANSPARENT_TAGS.has(this.tagName?.toLowerCase())) {
          this.style.display = 'contents';
        }
        if (typeof window !== 'undefined' && window.__VEDA_DEVTOOLS_HOOK__) {
          window.__VEDA_DEVTOOLS_HOOK__.trackComponent(this);
        }
        this._applyAttributeProps();
        await this.populate();
        if (!this.isConnected) return;
        const added = this.added();
        if (added instanceof Promise) await added;
        if (!this.isConnected) return;
        await this.update();
      } catch (error) {
        console.log(this, 'Component render error', error);
      } finally {
        this.#setRendered();
      }
    }

    async disconnectedCallback () {
      try {
        if (typeof window !== 'undefined' && window.__VEDA_DEVTOOLS_HOOK__) {
          window.__VEDA_DEVTOOLS_HOOK__.untrackComponent(this);
        }
        this.#snapshotProps();
        this.#disposeControllers();
        this.#cleanupEffects();
        this.#cleanupEventListeners();
        if (this.#holdsSubscription) {
          Subscription.release(this);
          this.#holdsSubscription = false;
        }
        this.#childrenRendered = [];
        this.refs = {};
        // Clear state properties via the raw target to release references (e.g. Models)
        // without triggering reactive updates in child components that haven't
        // disconnected yet.
        if (this.state) {
          const raw = toRaw(this.state);
          for (const key of Object.keys(raw)) raw[key] = null;
        }
        const removed = this.removed();
        if (removed instanceof Promise) await removed;
      } catch (error) {
        console.log(this, 'Component remove error', error);
      } finally {
        this.#resolveDeferredFn?.();
        this.#resolveDeferredFn = null;
        this.#deferredRendered = null;
        this.#setRendered();
      }
    }

    #cleanupEffects() {
      this.#effects.forEach(c => c());
      this.#effects = [];
      this.#renderEffects.forEach(c => c());
      this.#renderEffects = [];
    }

    #cleanupEventListeners() {
      this.#eventListeners.forEach(({ node, eventName, handler }) => {
        node.removeEventListener(eventName, handler);
      });
      this.#eventListeners = [];
    }

    #snapshotProps() {
      if (!this.#propsSchema) return;
      this.#propSnapshot = {};
      for (const key of Object.keys(this.#propsSchema)) {
        if (Object.hasOwn(this.state, key)) this.#propSnapshot[key] = this.state[key];
      }
    }

    #disposeController(controller) {
      for (const cleanup of controller.cleanups.splice(0)) {
        try { cleanup(); } catch (error) { console.error('Error in component controller cleanup:', error); }
      }
      try { controller.dispose?.(); } catch (error) { console.error('Error disposing component controller:', error); }
    }

    #disposeControllers() {
      for (const controller of this.#controllers.splice(0)) this.#disposeController(controller);
    }

    static get observedAttributes() {
      const inherited = super.observedAttributes ?? [];
      const fromSchema = schemaAttributeNames(getPropsSchema(this));
      return [...new Set([...inherited, ...fromSchema])];
    }

    attributeChangedCallback(name, oldValue, newValue) {
      if (!this.#propsSchema || oldValue === newValue) return;

      const key = Object.keys(this.#propsSchema)
        .find((candidate) => attributeNameFor(this.#propsSchema, candidate) === name);
      if (!key) return;

      const value = newValue == null ? undefined : newValue;
      const normalized = normalizePropValue(
        this.#propsSchema, key, value, 'attribute', this.props ?? this.state, this,
      );

      if (normalized === undefined) delete this.state[key];
      else if (!Object.is(this.state[key], normalized)) this.state[key] = normalized;
    }

    _applyAttributeProps() {
      if (!this.#propsSchema) return;

      for (const key of Object.keys(this.#propsSchema)) {
        if (this.state[key] != null) continue;

        if (this.#propSnapshot && Object.hasOwn(this.#propSnapshot, key)) {
          this.state[key] = this.#propSnapshot[key];
          continue;
        }

        const attribute = attributeNameFor(this.#propsSchema, key);
        const present = attribute != null && this.hasAttribute(attribute);
        const value = present ? this.getAttribute(attribute) : undefined;
        const normalized = normalizePropValue(
          this.#propsSchema, key, value, 'attribute', this.props ?? this.state, this,
        );

        if (normalized !== undefined) this.state[key] = normalized;
      }
    }

    // ---------- Lifecycle Hooks (override in subclass) ----------
    added () {}
    pre () {}
    render () { return this.template ?? this.innerHTML; }
    post () {}
    removed () {}

    // ---------- Internal API (used by If/Loop/Virtual) ----------
    _cleanupAllEventListeners() { this.#cleanupEventListeners(); }
    _getRenderEffectsCount() { return this.#renderEffects.length; }
    _extractRenderEffects(startIndex) { return this.#renderEffects.splice(startIndex); }
    _getEventListenersCount() { return this.#eventListeners.length; }
    _extractEventListeners(startIndex) { return this.#eventListeners.splice(startIndex); }
    _stopEventListeners(listeners) {
      if (!listeners) return;
      for (const { node, eventName, handler } of listeners) {
        node.removeEventListener(eventName, handler);
      }
    }

    _deferRendered() {
      this.#deferredRendered = new Promise(resolve => {
        this.#resolveDeferredFn = resolve;
      });
    }

    // Context/Place render parent-authored templates; override to pass host eval context.
    _processEvalContext() {
      return null;
    }

    _resolveDeferred() {
      this.#resolveDeferredFn?.();
      this.#resolveDeferredFn = null;
    }

    // ---------- Render Pipeline ----------
    async update () {
      const _renderStart = performance.now();
      try {
        this.#childrenRendered = [];
        this.refs = {};
        this.#renderEffects.forEach(c => c());
        this.#renderEffects = [];
        this.#cleanupEventListeners();

        const pre = this.pre();
        if (pre instanceof Promise) await pre;

        let html = this.render();
        if (html instanceof Promise) html = await html;
        if (typeof html === 'undefined') {
          const post = this.post();
          if (post instanceof Promise) await post;
          return;
        }

        html = typeof html === 'string' ? html.replaceAll(marker, '') : html;
        let template = document.createElement('template');
        template.innerHTML = html;
        let fragment = template.content;

        this._process(fragment, this._processEvalContext());

        const container = this.hasAttribute('shadow')
          ? this.shadowRoot ?? (this.attachShadow({mode: 'open'}), this.shadowRoot)
          : this;
        container.replaceChildren(fragment);

        if (typeof window !== 'undefined' && window.__VEDA_DEVTOOLS_HOOK__) {
          window.__VEDA_DEVTOOLS_HOOK__.trackComponentRender(this, _renderStart);
        }

        const post = this.post(fragment);
        if (post instanceof Promise) await post;

        template.remove();
        template = null;
        fragment = null;
      } catch (error) {
        console.log(this, 'Component render error', error);
      }
    }

    async populate () {
      if (this.hasAttribute('about')) {
        const uri = this.getAttribute('about');
        if (!this.state.model || this.state.model.id !== uri) {
          this.state.model = new ModelClass(uri);
        }
      } else if (this.state.model?.id) {
        this.setAttribute('about', this.state.model.id);
      }
      if (this.state.model) {
        try { await this.state.model.load?.(); } catch { /* Backend not configured */ }
        if (this.isConnected && this.state.model && !this.#holdsSubscription) {
          this.state.model.subscribe?.(this);
          this.#holdsSubscription = true;
        }
      }
    }

    // ========================================================================
    // DOM BINDING - Expression processing in text nodes and attributes
    // ========================================================================

    #processTextNode(textNode) {
      // Skip already processed nodes or nodes inside <style>/<script>
      if (textNode.__vedaProcessed) return;
      const parent = textNode.parentNode;
      if (parent && (parent.tagName === 'STYLE' || parent.tagName === 'SCRIPT')) return;

      const text = textNode.nodeValue;
      EXPR_REGEX.lastIndex = 0;
      if (!EXPR_REGEX.test(text)) return;
      EXPR_REGEX.lastIndex = 0;

      // Parse text into parts: static text and expressions
      const parts = [];
      let lastIndex = 0;
      let match;

      while ((match = EXPR_REGEX.exec(text)) !== null) {
        if (match.index > lastIndex) {
          parts.push({ type: 's', value: text.substring(lastIndex, match.index) });
        }
        parts.push({ type: 'e', code: match[1].trim() });
        lastIndex = EXPR_REGEX.lastIndex;
      }
      if (lastIndex < text.length) {
        parts.push({ type: 's', value: text.substring(lastIndex) });
      }

      if (this.#isReactive) {
        const evalContext = this._currentEvalContext || this;
        const nodes = parts.map(part => {
          if (part.type === 's') return document.createTextNode(part.value);
          const node = document.createTextNode('');
          const cleanup = effect(() => {
            node.nodeValue = sanitizeExpressionResult(
              ExpressionParser.evaluateAuto(part.code, evalContext)
            );
          }, { component: this, internal: true });
          this.#renderEffects.push(cleanup);
          return node;
        });

        textNode.nodeValue = '';
        let insertAfter = textNode;
        for (const node of nodes) {
          node.__vedaProcessed = true;
          parent.insertBefore(node, insertAfter.nextSibling);
          insertAfter = node;
        }
      } else {
        textNode.nodeValue = text.replace(EXPR_REGEX, (_, code) =>
          sanitizeExpressionResult(evalExpr(code, this)));
        textNode.__vedaProcessed = true;
      }
    }

    _process (fragment, evalContext = null) {
      const previousContext = this._currentEvalContext;

      if (!evalContext) {
        evalContext = this.state;
        if (evalContext && typeof evalContext === 'object') {
          Object.setPrototypeOf(evalContext, this);
        }
      }
      this._currentEvalContext = evalContext;

      const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();

      while (node) {
        if (node.nodeType === Node.TEXT_NODE) {
          this.#processTextNode(node);
          node = walker.nextNode();
          continue;
        }

        const tag = node.tagName.toLowerCase();
        const hasIs = node.hasAttribute('is');
        const hasDash = tag.includes('-');
        const hasProp = node.hasAttribute('property');
        const hasRel = node.hasAttribute('rel');
        const hasAbout = node.hasAttribute('about');
        const hasItems = node.hasAttribute('items');
        const hasCondition = !hasItems && node.hasAttribute('condition');

        // Plain native element - just process attributes
        if (!hasDash && !hasIs && !hasAbout && !hasProp && !hasRel && !hasItems && !hasCondition) {
          this.#processAttributes(node);
          node = walker.nextNode();
          continue;
        }

        let component;
        const copyAttrs = (skip) => {
          for (const attr of node.attributes) {
            if (attr.nodeName !== skip) component.setAttribute(attr.nodeName, attr.nodeValue);
          }
        };

        if (hasDash) {
          // Custom element (e.g., <my-component>)
          if (!customElements.get(tag)) throw Error(`Custom elements registry has no entry for tag '${tag}'`);
          component = document.createElement(tag);
          copyAttrs();
        } else if (hasIs) {
          // Customized built-in (e.g., <div is="my-div">)
          const is = node.getAttribute('is');
          if (!customElements.get(is)) throw Error(`Custom elements registry has no entry for '${is}'`);
          component = document.createElement(tag, {is});
          component.setAttribute('is', is);
          copyAttrs('is');
        } else if (hasProp || hasRel) {
          // Property/Relation component
          const type = hasProp ? 'property' : 'rel';
          const is = `${tag}-${type}-component`;
          if (!customElements.get(is)) {
            customElements.define(is, (type === 'property' ? PropertyComponent : RelationComponent)(node.constructor), {extends: tag});
          }
          component = document.createElement(tag, {is});
          component.setAttribute('is', is);
          copyAttrs();
          if (!component.hasAttribute('about')) {
            const model = this._currentEvalContext?.model || this.state.model;
            if (model) component.state.model = model;
          }
        } else if (hasAbout) {
          // Inline component with about attribute
          const is = `${tag}-inline-component`;
          if (!customElements.get(is)) {
            customElements.define(is, Component(node.constructor), {extends: tag});
          }
          component = document.createElement(tag, {is});
          component.setAttribute('is', is);
          copyAttrs();
        } else if (hasItems) {
          // Semantic HTML Loop (e.g., <ul items="...">, <tbody items="...">)
          const is = `${tag}-loop-component`;
          if (!customElements.get(is)) {
            customElements.define(is, LoopComponent(node.constructor), {extends: tag});
          }
          component = document.createElement(tag, {is});
          component.setAttribute('is', is);
          copyAttrs();
        } else if (hasCondition) {
          // Semantic HTML If (e.g., <div condition="...">, <tbody condition="...">)
          const is = `${tag}-if-component`;
          if (!customElements.get(is)) {
            customElements.define(is, IfComponent(node.constructor), {extends: tag});
          }
          component = document.createElement(tag, {is});
          component.setAttribute('is', is);
          copyAttrs();
        }

        // Propagate current eval context so child components (e.g. veda-if inside veda-loop)
        // can access loop variables through the prototype chain
        component._vedaEvalContext = this._currentEvalContext;
        component.template = node.innerHTML.trim();
        this.#processAttributes(component);
        node.parentNode.replaceChild(component, node);
        this.#childrenRendered.push(component.rendered);

        // Find next node
        walker.currentNode = component;
        let next = component.nextSibling;
        if (!next) {
          let p = component.parentNode;
          while (p && p.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
            if (p.nextSibling) { next = p.nextSibling; break; }
            p = p.parentNode;
          }
        }
        if (next) walker.currentNode = next;
        node = next;
      }

      this._currentEvalContext = previousContext;
    }

    #isComponentElement(el) {
      return !!(el?.tagName?.includes('-') || el?.hasAttribute?.('is'));
    }

    #isFrameworkElement(el) {
      const tag = el.tagName?.toLowerCase();
      const isAttr = el.getAttribute?.('is');
      return tag === 'veda-if' || tag === 'veda-loop' || tag === 'veda-virtual'
        || tag === 'veda-context' || tag === 'veda-slot' || tag === 'veda-place'
        || !!isAttr?.endsWith('-loop-component')
        || !!isAttr?.endsWith('-if-component');
    }

    #ancestorElement(el) {
      return el.parentElement || el.getRootNode?.()?.host || null;
    }

    #processAttributes (node) {
      if (node.tagName && (node.tagName.includes('-') || node.hasAttribute('is'))) {
        this.#processCustomComponentAttributes(node);
        return;
      }

      this.#processNativeElementAttributes(node);
    }

    #processCustomComponentAttributes(node) {
      const skip = this.#isFrameworkElement(node)
        ? ['condition', 'items', 'as', 'key', 'item-key', 'height', 'item-height', 'overscan']
        : [];

      for (const attr of [...node.attributes]) {
        const hasExpr = attr.value?.includes('{');
        if (attr.name === 'ref') {
          this.#processRef(node, attr);
        } else if (attr.nodeName.startsWith(':')) {
          this.#processPropertyBinding(node, attr);
        } else if (attr.name.startsWith('on') && attr.name.length > 2 && hasExpr) {
          this.#processEventAttribute(node, attr);
        } else if (!skip.includes(attr.name) && hasExpr) {
          this.#processAttrExpr(node, attr, false);
        }
      }
    }

    #processPropertyBinding(node, attr) {
      const propName = attr.nodeName.slice(1).replace(/-([a-z])/g, (_, l) => l.toUpperCase());
      const expr = attr.nodeValue;
      node.removeAttribute(attr.nodeName);

      const evalContext = this._currentEvalContext || this;
      const target = node.state || node;

      // Check for pure expression (single {expr} with no surrounding text)
      const pureExpr = expr.match(/^\{([^}]+)\}$/);

      const assignValue = (code, context) => {
        try {
          const owned = resolveOwnedFromExpr(code, context);
          if (owned) return bindOwned(owned.fn, owned.owner);
        } catch { /* not a function path */ }
        return ExpressionParser.evaluateAuto(code, context);
      };

      if (this.#isReactive && expr.includes('{')) {
        const cleanup = effect(() => {
          if (pureExpr) {
            target[propName] = assignValue(pureExpr[1].trim(), evalContext);
          } else {
            target[propName] = expr.replace(EXPR_REGEX, (_, code) => evalExpr(code, evalContext));
          }
        }, { component: this, internal: true });
        this.#renderEffects.push(cleanup);
      } else {
        if (pureExpr) {
          target[propName] = assignValue(pureExpr[1].trim(), this);
        } else {
          target[propName] = expr.replace(EXPR_REGEX, (_, code) => evalExpr(code, this));
        }
      }
    }

    #processRef(node, attr) {
      const name = attr.value.trim();
      node.removeAttribute('ref');
      if (!name) return;
      const target = this._vedaRefsTarget || this;
      if (!target.refs) target.refs = {};
      target.refs[name] = node;
    }

    #processBind(node, attr) {
      const expr = attr.value.match(/^\{([^}]+)\}$/)?.[1]?.trim();
      node.removeAttribute(attr.nodeName);
      if (!expr || !ExpressionParser.isSafe(expr)) {
        console.warn(`bind expects a simple path, got '${attr.value}'`);
        return;
      }

      const evalContext = this._currentEvalContext || this;
      const isCheckbox = node.type === 'checkbox';
      const isRadio = node.type === 'radio';

      const applyValue = (value) => {
        if (isRadio) {
          node.checked = String(value ?? '') === String(node.value);
        } else if (isCheckbox) {
          node.checked = !!value;
        } else if (node.value !== String(value ?? '')) {
          node.value = value ?? '';
        }
      };

      if (this.#isReactive) {
        const cleanup = effect(() => {
          applyValue(ExpressionParser.evaluate(expr, evalContext));
        }, { component: this, internal: true });
        this.#renderEffects.push(cleanup);
      } else {
        applyValue(ExpressionParser.evaluate(expr, evalContext));
      }

      const handler = (e) => {
        if (isRadio) {
          if (e.target.checked) assignExprPath(evalContext, expr, e.target.value);
          return;
        }
        const value = isCheckbox ? e.target.checked : e.target.value;
        assignExprPath(evalContext, expr, value);
      };
      const eventName = isCheckbox || isRadio || node.tagName === 'SELECT' ? 'change' : 'input';
      node.addEventListener(eventName, handler);
      this.#eventListeners.push({ node, eventName, handler });
    }

    #processNativeElementAttributes(node) {
      for (const attr of [...node.attributes]) {
        const name = attr.name;
        const hasExpr = attr.value?.includes('{');
        if (name === 'bind') {
          this.#processBind(node, attr);
        } else if (name === 'ref') {
          this.#processRef(node, attr);
        } else if (name.startsWith(':')) {
          this.#processPropertyBinding(node, attr);
        } else if (name.startsWith('on') && name.length > 2 && hasExpr) {
          this.#processEventAttribute(node, attr);
        } else if (hasExpr) {
          this.#processAttrExpr(node, attr, true);
        }
      }
    }

    #processEventAttribute(node, attr) {
      const eventName = attr.name.slice(2).toLowerCase();
      const expr = attr.value.replace(/[{}]/g, '').trim();
      node.removeAttribute(attr.name);

      const methodMatch = expr.match(METHOD_NAME_RE);
      const evalContext = this._currentEvalContext || this;

      let handler;
      if (methodMatch) {
        const methodName = methodMatch[1];
        handler = (e) => {
          const found = findOwnedFunction(evalContext, methodName);
          if (!found) {
            console.warn(`Method '${methodName}' not found`);
            return;
          }
          found.fn.call(found.owner, e, node);
        };
      } else {
        try {
          const owned = resolveOwnedFromExpr(expr, evalContext);
          if (owned) {
            handler = (e) => owned.fn.call(owned.owner, e, node);
          } else {
            console.warn(`Handler '${expr}' did not resolve to a function`);
            return;
          }
        } catch (error) {
          console.warn(`Invalid event handler '${expr}':`, error.message);
          return;
        }
      }

      if (handler) {
        node.addEventListener(eventName, handler);
        this.#eventListeners.push({ node, eventName, handler });
      } else {
        console.warn(`Handler '${expr}' did not resolve to a function`);
      }
    }

    // Unified attribute expression handler
    // isNative=true: use smart property handling (value, checked, etc.)
    // isNative=false: simple setAttribute for custom components
    #processAttrExpr(node, attr, isNative) {
      const attrName = attr.nodeName;
      const template = attr.nodeValue;
      const ctx = this._currentEvalContext || this;
      const isReactive = ctx.__isReactive || ctx.state?.__isReactive || false;

      EXPR_REGEX.lastIndex = 0;
      if (!EXPR_REGEX.test(template)) return;

      if (isReactive) {
        if (isNative) node.removeAttribute(attrName);
        const cleanup = effect(() => {
          if (isNative) {
            const { value, hasNull } = this.#evaluateTemplate(template, ctx);
            this.#setAttributeOrProperty(node, attrName, value, hasNull);
          } else {
            const value = template.replace(EXPR_REGEX, (_, code) =>
              sanitizeExpressionResult(evalExpr(code, ctx)));
            if (node.getAttribute(attrName) !== value) node.setAttribute(attrName, value);
          }
        }, { component: this, internal: true });
        this.#renderEffects.push(cleanup);
      } else if (isNative) {
        const { value, hasNull } = this.#evaluateTemplate(template, this);
        this.#setAttributeOrProperty(node, attrName, value, hasNull, attr);
      } else {
        attr.nodeValue = template.replace(EXPR_REGEX, (_, code) =>
          sanitizeExpressionResult(evalExpr(code, this)));
      }
    }

    #evaluateTemplate(template, context) {
      let hasNull = false;
      const value = template.replace(EXPR_REGEX, (_, code) => {
        const raw = evalExpr(code, context);
        if (raw == null) hasNull = true;
        return sanitizeExpressionResult(raw);
      });
      return { value, hasNull };
    }

    #setAttributeOrProperty(node, attrName, value, hasNull, attr = null) {
      // Check if this attribute should be set as DOM property
      // Properties like value, checked, disabled exist on DOM elements
      // Exclude style/class - they have object types and need attribute handling
      const shouldUseProperty = attrName in node &&
                                !attrName.startsWith('data-') &&
                                attrName !== 'style' &&
                                attrName !== 'class';

      if (shouldUseProperty) {
        // Boolean properties need special handling
        if (typeof node[attrName] === 'boolean') {
          const boolValue = !hasNull && value !== 'false' &&
                           (value === 'true' || value === '' || value === attrName || value === true);
          if (node[attrName] !== boolValue) {
            node[attrName] = boolValue;
            node.toggleAttribute(attrName, boolValue);
          }
        } else {
          // String/other properties (like value)
          if (node[attrName] !== value) {
            node[attrName] = value;
          }
        }
      } else {
        // Regular attribute
        if (attr) {
          attr.nodeValue = value;
        } else if (node.getAttribute(attrName) !== value) {
          node.setAttribute(attrName, value);
        }
      }
    }

    // ========================================================================
    // PUBLIC API - Reactivity helpers
    // ========================================================================

    effect(fn) {
      const cleanup = effect(fn, { component: this });
      this.#effects.push(cleanup);
      return cleanup;
    }

    /**
     * Watch a value and run callback when it changes (reference equality).
     * For arrays: watch length or reassign after mutation.
     */
    watch(getter, callback, options = {}) {
      let oldValue, isFirst = true;
      const cleanup = effect(() => {
        const newValue = getter();
        if (isFirst) {
          isFirst = false;
          oldValue = newValue;
          if (options.immediate) callback(newValue, undefined);
        } else if (newValue !== oldValue) {
          callback(newValue, oldValue);
          oldValue = newValue;
        }
      }, { ...options, component: this });
      this.#effects.push(cleanup);
      return cleanup;
    }

    /**
     * Attach a component controller with encapsulated behavior.
     *
     * The controller receives `props`, the domain `model` and lifecycle helpers.
     * It is expected to read those instead of reaching into `this.state`.
     * Returned `dispose()` or a returned function is called on disconnect.
     * Register controllers in `added()` when they should be re-created after
     * reconnect.
     */
    addController(controller) {
      const isObject = controller != null && typeof controller === 'object';
      const setup = typeof controller === 'function' ? controller : controller?.setup;
      if (typeof setup !== 'function') {
        throw new TypeError('Component.addController() expects a function or an object with setup()');
      }

      const record = {cleanups: [], dispose: null};
      this.#controllers.push(record);
      const component = this;

      const context = {
        props: this.props ?? Object.create(null),
        element: this,
        get model() {
          return component.state?.model ?? undefined;
        },
        effect: (fn) => this.effect(fn),
        watch: (getter, callback, options) => this.watch(getter, callback, options),
        onCleanup: (fn) => {
          if (typeof fn !== 'function') return () => {};
          record.cleanups.push(fn);
          return fn;
        },
        listen: (target, event, handler) => {
          target.addEventListener(event, handler);
          record.cleanups.push(() => target.removeEventListener(event, handler));
          return handler;
        },
        debounce: (fn, wait = 0) => {
          let timer = null;
          const debounced = (...args) => {
            if (timer != null) clearTimeout(timer);
            timer = setTimeout(() => {
              timer = null;
              fn(...args);
            }, wait);
          };
          debounced.cancel = () => {
            if (timer != null) clearTimeout(timer);
            timer = null;
          };
          record.cleanups.push(debounced.cancel);
          return debounced;
        },
      };

      let result;
      try {
        result = setup.call(isObject ? controller : undefined, context);
      } catch (error) {
        this.#controllers.splice(this.#controllers.indexOf(record), 1);
        this.#disposeController(record);
        throw error;
      }

      if (typeof result === 'function') record.dispose = result;
      else if (result && typeof result.dispose === 'function') record.dispose = () => result.dispose();
      else if (isObject && typeof controller.dispose === 'function') record.dispose = () => controller.dispose();

      return result;
    }

    #isTransparentParent(el) {
      const tag = el.tagName?.toLowerCase();
      const isAttr = el.getAttribute?.('is');
      return tag === 'veda-if' || tag === 'veda-loop'
        || tag === 'veda-context' || tag === 'veda-slot' || tag === 'veda-place'
        || !!isAttr?.endsWith('-loop-component')
        || !!isAttr?.endsWith('-if-component');
    }

    _findParentComponent() {
      let parent = this.#ancestorElement(this);
      for (let d = 0; parent && d < MAX_TREE_DEPTH; d++, parent = this.#ancestorElement(parent)) {
        if (this.#isComponentElement(parent) && !this.#isTransparentParent(parent)) {
          return parent;
        }
      }
      return null;
    }
  }
}

export {reactive, effect};
