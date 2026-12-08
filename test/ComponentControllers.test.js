import {window} from './setup-dom.js';
import {Component, defineProps} from '../src/view/index.js';
import {html} from '../src/components/Component.js';
import {flushEffects} from '../src/Effect.js';
import {createTestComponent} from './helpers.js';

export default ({test, assert}) => {
  test('Component.addController - controller receives props, model and lifecycle helpers', async () => {
    class ControllerHost extends Component(HTMLElement) {
      static props = defineProps({label: String});

      constructor() {
        super();
        this.state.model = {id: 'd:one'};
        this.cleaned = 0;
        this.disposed = 0;
        this.controller = null;
        this.contextKeys = null;
        this.seenModels = [];
      }

      added() {
        this.controller = this.addController((context) => {
          this.contextKeys = Object.keys(context).sort();
          const local = {label: context.props.label, clicks: 0};
          context.listen(context.element, 'ping', () => local.clicks++);
          context.effect(() => this.seenModels.push(context.model?.id));
          context.onCleanup(() => this.cleaned++);
          return {
            local,
            dispose: () => this.disposed++,
          };
        });
      }

      render() {
        return html`<span class="label">{this.props.label}</span>`;
      }
    }

    const {component, cleanup} = await createTestComponent(ControllerHost, {
      setup(element) {
        element.setAttribute('label', 'hello');
      },
    });
    await flushEffects();

    assert.deepEqual(component.contextKeys, [
      'debounce', 'effect', 'element', 'listen', 'model', 'onCleanup', 'props', 'watch',
    ]);
    assert.equal(component.controller.local.label, 'hello');
    assert(component.seenModels.includes('d:one'), 'effect should read the model through the controller context');

    component.dispatchEvent(new window.Event('ping'));
    assert.equal(component.controller.local.clicks, 1);

    component.state.model = {id: 'd:two'};
    await flushEffects();
    assert(component.seenModels.includes('d:two'), 'effect should track model changes');

    component.setAttribute('label', 'bye');
    await flushEffects();
    assert.equal(component.props.label, 'bye');
    assert.equal(component.querySelector('.label').textContent, 'bye');

    const firstController = component.controller;
    cleanup();
    assert.equal(component.cleaned, 1, 'onCleanup should run on disconnect');
    assert.equal(component.disposed, 1, 'dispose should run on disconnect');

    firstController.local.clicks = 10;
    component.dispatchEvent(new window.Event('ping'));
    assert.equal(firstController.local.clicks, 10, 'listener should be removed on disconnect');

    const nextContainer = document.createElement('div');
    document.body.appendChild(nextContainer);
    nextContainer.appendChild(component);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushEffects();

    assert.notEqual(component.controller, firstController, 'controller registered in added() should be recreated');
    assert.equal(component.controller.local.label, 'bye', 'recreated controller should see current props');

    component.dispatchEvent(new window.Event('ping'));
    assert.equal(component.controller.local.clicks, 1);

    cleanup();
    nextContainer.remove();
  });

  test('Component.addController - object controller can expose setup() and dispose()', async () => {
    class ObjectControllerHost extends Component(HTMLElement) {
      static props = defineProps({mode: {type: String, default: 'view'}});

      constructor() {
        super();
        this.disposed = 0;
      }

      added() {
        const controller = {
          value: null,
          setup({props}) {
            this.value = props.mode;
            return this;
          },
          dispose: () => this.disposed++,
        };
        this.controller = this.addController(controller);
      }

      render() {
        return '';
      }
    }

    const {component, cleanup} = await createTestComponent(ObjectControllerHost);
    assert.equal(component.controller.value, 'view');
    cleanup();
    assert.equal(component.disposed, 1);
  });

  test('Component.addController - debounce helper is cancelled on disconnect', async () => {
    class DebounceControllerHost extends Component(HTMLElement) {
      constructor() {
        super();
        this.calls = 0;
      }

      added() {
        this.addController(({debounce}) => {
          this.fire = debounce(() => this.calls++, 5);
        });
      }

      render() {
        return '';
      }
    }

    const {component, cleanup} = await createTestComponent(DebounceControllerHost);
    component.fire();
    cleanup();

    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(component.calls, 0, 'pending debounce should be cancelled on disconnect');
  });

  test('Component.addController - model is Model | undefined', async () => {
    class ModelContextHost extends Component(HTMLElement) {
      constructor() {
        super();
        this.controllerContext = null;
      }

      added() {
        this.controllerContext = this.addController((context) => context);
      }

      render() {
        return '';
      }
    }

    const {component, cleanup} = await createTestComponent(ModelContextHost);
    assert.strictEqual(component.controllerContext.model, undefined);

    component.state.model = {id: 'd:test'};
    assert.equal(component.controllerContext.model.id, 'd:test');

    cleanup();
    assert.strictEqual(component.controllerContext.model, undefined);
  });

  test('Component.addController - invalid controller throws', async () => {
    class InvalidControllerHost extends Component(HTMLElement) {
      render() {
        return '';
      }
    }

    const {component, cleanup} = await createTestComponent(InvalidControllerHost);
    assert.throws(() => component.addController(null), /expects a function/);
    assert.throws(() => component.addController({}), /expects a function/);
    cleanup();
  });
};
