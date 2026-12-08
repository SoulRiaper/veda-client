/**
 * Runtime prop contract for veda-jsx components.
 *
 * This is the "A" layer: no build-time type inference, but a stable runtime
 * contract between a parent and a child:
 *
 *   const props = defineProps({
 *     label: {type: String, required: true},
 *     count: {type: Number, default: 0},
 *     open:  {type: Boolean, default: false},
 *     model: {type: Object, required: true},
 *     onSelect: {type: Function},
 *   });
 *
 *   class Child extends Component(HTMLElement) {
 *     static props = props;
 *   }
 *
 *   const Card = defineProps({title: String}, ({title}) => <section>{title}</section>);
 *
 * Values are normalised once at the boundary (JSX prop or DOM attribute) and
 * written into the component's reactive `state`; `this.props` is a read-only
 * view over the same state. Validation is a dev-time diagnostic, never a
 * thrown exception at runtime.
 */

const DEV = (() => {
  try {
    return typeof process === 'undefined' || process.env?.NODE_ENV !== 'production';
  } catch {
    return true;
  }
})();

const CONSTRUCTOR_NAMES = new WeakMap([
  [String, 'String'],
  [Number, 'Number'],
  [Boolean, 'Boolean'],
  [Object, 'Object'],
  [Array, 'Array'],
  [Function, 'Function'],
]);

const normalisedSchemas = new WeakSet();
const schemaCache = new WeakMap();

let reporter = defaultReporter;

function defaultReporter(message, details) {
  if (!DEV) return;
  if (details) console.error(`[veda-jsx props] ${message}`, details);
  else console.error(`[veda-jsx props] ${message}`);
}

/**
 * Replace the default `console.error` reporter. Useful in tests and host apps.
 * @param {(message: string, details?: unknown) => void | null} fn
 */
export function setPropsReporter(fn) {
  reporter = typeof fn === 'function' ? fn : defaultReporter;
}

function report(component, key, message) {
  const tag = component?.tagName?.toLowerCase?.()
    || component?.tag
    || component?.name
    || 'component';
  reporter(`<${tag}> prop "${key}": ${message}`);
}

/**
 * Report a prop that crossed the component boundary but is not declared in
 * `static props`. This turns typos into visible diagnostics when a schema is
 * present, while leaving schema-less legacy components unchanged.
 */
export function reportUnknownProp(component, key) {
  report(component, key, 'is not declared in the props schema');
}

export function propKey(name) {
  return String(name).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function isPlainObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeType(type) {
  if (type == null) return null;
  if (Array.isArray(type)) return type.filter(Boolean);
  return [type];
}

function normalizeDescriptor(raw) {
  if (typeof raw === 'function' || Array.isArray(raw)) {
    const type = normalizeType(raw);
    return {
      type,
      required: false,
      hasDefault: false,
      default: undefined,
      validator: null,
      coerce: null,
      attribute: hasPrimitiveType(type),
    };
  }

  if (!isPlainObject(raw)) {
    throw new TypeError('defineProps: a prop must be a constructor or an options object');
  }

  const type = normalizeType(raw.type);
  const explicitAttribute = raw.attribute;
  const attribute = explicitAttribute === false
    ? false
    : typeof explicitAttribute === 'string'
      ? explicitAttribute
      : hasPrimitiveType(type);

  return {
    type,
    required: raw.required === true,
    hasDefault: Object.hasOwn(raw, 'default'),
    default: raw.default,
    validator: typeof raw.validator === 'function' ? raw.validator : null,
    coerce: typeof raw.coerce === 'function' ? raw.coerce : null,
    attribute,
  };
}

function hasPrimitiveType(types) {
  return !!types && (types.includes(String) || types.includes(Number) || types.includes(Boolean));
}

export function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    throw new TypeError('defineProps: schema must be an object');
  }
  if (normalisedSchemas.has(schema)) return schema;
  if (schemaCache.has(schema)) return schemaCache.get(schema);

  const out = {};
  for (const [name, raw] of Object.entries(schema)) {
    out[propKey(name)] = normalizeDescriptor(raw);
  }

  normalisedSchemas.add(out);
  schemaCache.set(schema, out);
  return out;
}

/**
 * Declare a prop schema.
 *
 *   defineProps({...})                 -> schema for static props
 *   defineProps({...}, FunctionComp)   -> attaches the schema to a function component
 */
export function defineProps(schema, target) {
  const normalised = normalizeSchema(schema);
  if (typeof target === 'function') {
    target.props = normalised;
    return target;
  }
  return normalised;
}

export function getPropsSchema(Ctor) {
  const schema = Ctor?.props;
  return schema ? normalizeSchema(schema) : null;
}

export function attributeNameFor(schema, key) {
  const descriptor = schema[key];
  if (!descriptor || descriptor.attribute === false) return null;
  if (typeof descriptor.attribute === 'string') return descriptor.attribute;
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

export function schemaAttributeNames(schema) {
  if (!schema) return [];
  return Object.keys(schema)
    .map((key) => attributeNameFor(schema, key))
    .filter(Boolean);
}

function hasType(types, Ctor) {
  return !!types && types.includes(Ctor);
}

function defaultValue(descriptor) {
  let value = descriptor.default;
  if (typeof value === 'function' && !hasType(descriptor.type, Function)) {
    value = value();
  }
  if (Array.isArray(value)) return [...value];
  if (isPlainObject(value) && Object.getPrototypeOf(value) === Object.prototype) {
    return {...value};
  }
  return value;
}

function matchesType(types, value) {
  if (!types || types.length === 0) return true;
  return types.some((Ctor) => {
    if (Ctor === String) return typeof value === 'string' || value instanceof String;
    if (Ctor === Number) return typeof value === 'number' && !Number.isNaN(value);
    if (Ctor === Boolean) return typeof value === 'boolean';
    if (Ctor === Function) return typeof value === 'function';
    if (Ctor === Array) return Array.isArray(value);
    if (Ctor === Object) return value !== null && typeof value === 'object' && !Array.isArray(value);
    try {
      return value instanceof Ctor;
    } catch {
      return false;
    }
  });
}

function coerceAttribute(descriptor, value, key) {
  const types = descriptor.type ?? [];
  if (hasType(types, Boolean)) {
    if (value === '' || value === key) return true;
    return value !== 'false' && value !== '0';
  }
  if (hasType(types, Number)) {
    const text = String(value).trim();
    return text === '' ? NaN : Number(text);
  }
  if (hasType(types, Object) || hasType(types, Array)) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (hasType(types, String)) return String(value);
  return value;
}

function coerceJsx(descriptor, value) {
  const types = descriptor.type ?? [];
  if (typeof value === 'string') {
    if (hasType(types, Number)) {
      const text = value.trim();
      return text === '' ? value : Number(text);
    }
    if (hasType(types, Boolean)) return value !== 'false';
  }
  return value;
}

/**
 * Normalise one prop value.
 *
 * `source` is `'jsx'` for compiler-set values, `'attribute'` for DOM
 * attributes, or `'default'`.
 */
export function normalizePropValue(schema, key, value, source, props, component) {
  const descriptor = schema[key];
  if (!descriptor) return value;

  const missing = source === 'attribute' ? value == null : value === undefined;

  if (missing) {
    if (descriptor.hasDefault) return defaultValue(descriptor);
    if (descriptor.required) report(component, key, 'is required');
    return undefined;
  }

  let next = descriptor.coerce
    ? descriptor.coerce(value, props)
    : source === 'attribute'
      ? coerceAttribute(descriptor, value, attributeNameFor(schema, key) ?? key)
      : coerceJsx(descriptor, value);

  if (!matchesType(descriptor.type, next)) {
    report(component, key, `expected ${describeType(descriptor.type)}, got ${describeValue(next)}`);
    return descriptor.hasDefault ? defaultValue(descriptor) : undefined;
  }

  if (descriptor.validator && DEV) {
    const result = descriptor.validator(next, props);
    if (result !== true && result !== undefined) {
      report(component, key, typeof result === 'string' ? result : 'failed validation');
    }
  }

  return next;
}

function describeType(types) {
  if (!types || types.length === 0) return 'any';
  return types.map((Ctor) => CONSTRUCTOR_NAMES.get(Ctor) || Ctor.name || 'custom').join(' | ');
}

function describeValue(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'Array';
  if (typeof value === 'object') return value.constructor?.name || 'Object';
  return typeof value;
}

export function applyDefaults(schema, target) {
  if (!schema) return;
  for (const [key, descriptor] of Object.entries(schema)) {
    if (!Object.hasOwn(target, key) && descriptor.hasDefault) {
      target[key] = defaultValue(descriptor);
    }
  }
}

/**
 * Read-only reactive view of the declared props.
 */
export function createPropsView(component, schema) {
  const state = component.state;
  return new Proxy(Object.create(null), {
    get(_target, key) {
      if (typeof key === 'symbol') return undefined;
      return state[key];
    },
    set(_target, key) {
      report(component, String(key), 'is read-only');
      return true;
    },
    has(_target, key) {
      return typeof key === 'string' && Object.hasOwn(schema, key);
    },
    ownKeys() {
      return Object.keys(schema);
    },
    getOwnPropertyDescriptor(_target, key) {
      if (typeof key === 'string' && Object.hasOwn(schema, key)) {
        return {enumerable: true, configurable: true};
      }
      return undefined;
    },
  });
}
