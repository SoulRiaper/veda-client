import './setup-dom.js';
import {Component, defineProps, setPropsReporter} from '../src/view/index.js';
import {html} from '../src/components/Component.js';
import {flushEffects} from '../src/Effect.js';
import {createTestComponent} from './helpers.js';

export default ({test, assert}) => {
  test('View props - attributes, defaults, kebab-case and reactivity', async () => {
    class PropsCard extends Component(HTMLElement) {
      static props = defineProps({
        about: String,
        mode: {type: String, default: 'view'},
        classId: String,
        count: {type: Number, default: 1},
        open: Boolean,
        data: {type: Object, default: () => ({value: 'default'})},
        onSelect: Function,
      });

      render() {
        return html`
          <span class="about">{this.props.about}</span>
          <span class="mode">{this.props.mode}</span>
          <span class="class-id">{this.props.classId}</span>
          <span class="count">{this.props.count}</span>
          <span class="open">{this.props.open}</span>
          <span class="data">{this.props.data.value}</span>
        `;
      }
    }

    const {component, cleanup} = await createTestComponent(PropsCard, {
      setup(element) {
        element.setAttribute('about', 'd:card');
        element.setAttribute('class-id', 'c-1');
        element.setAttribute('count', '5');
        element.setAttribute('open', '');
      },
    });

    assert.equal(component.querySelector('.about').textContent, 'd:card');
    assert.equal(component.querySelector('.mode').textContent, 'view');
    assert.equal(component.querySelector('.class-id').textContent, 'c-1');
    assert.equal(component.querySelector('.count').textContent, '5');
    assert.equal(component.querySelector('.open').textContent, 'true');
    assert.equal(component.querySelector('.data').textContent, 'default');
    assert.equal(component.props.data.value, 'default');

    component.setAttribute('class-id', 'c-2');
    await flushEffects();
    assert.equal(component.querySelector('.class-id').textContent, 'c-2');

    cleanup();
  });

  test('View props - required, validator and read-only proxy report diagnostics', async () => {
    const messages = [];
    setPropsReporter((message) => messages.push(message));

    try {
      class RequiredProps extends Component(HTMLElement) {
        static props = defineProps({
          label: {
            type: String,
            required: true,
            validator: (value) => value.length >= 3 || 'too short',
          },
        });

        render() {
          return html`<span>{this.props.label ?? ''}</span>`;
        }
      }

      const {component, cleanup} = await createTestComponent(RequiredProps);

      assert(
        messages.some((message) => message.includes('"label"') && message.includes('required')),
        'missing required prop should be reported',
      );

      component.props.label = 'written';
      assert.equal(component.state.label, undefined, 'props proxy must not write state');
      assert(
        messages.some((message) => message.includes('"label"') && message.includes('read-only')),
        'writing to props should be reported as read-only',
      );

      component.setAttribute('label', 'ab');
      await flushEffects();
      assert.equal(component.props.label, 'ab');
      assert(
        messages.some((message) => message.includes('"label"') && message.includes('too short')),
        'validator result should be reported',
      );

      cleanup();
    } finally {
      setPropsReporter(null);
    }
  });

  test('View props - observedAttributes only contains attribute-backed props', () => {
    class ObservedProps extends Component(HTMLElement) {
      static props = defineProps({
        plain: String,
        classId: String,
        payload: Object,
        onPick: Function,
        disabled: {type: Boolean, attribute: 'data-disabled'},
        hidden: {type: String, attribute: false},
      });
    }

    assert.deepEqual(
      ObservedProps.observedAttributes,
      ['plain', 'class-id', 'data-disabled'],
    );
  });

  test('View props - declared props survive disconnect and reconnect', async () => {
    class ReconnectProps extends Component(HTMLElement) {
      static props = defineProps({classId: String});

      render() {
        return html`<span class="value">{this.props.classId}</span>`;
      }
    }

    const {component, container, cleanup} = await createTestComponent(ReconnectProps, {
      setup(element) {
        element.setAttribute('class-id', 'from-attribute');
      },
    });

    component.state.classId = 'imperative';
    await flushEffects();
    cleanup();

    const nextContainer = document.createElement('div');
    document.body.appendChild(nextContainer);
    nextContainer.appendChild(component);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushEffects();

    assert.equal(component.props.classId, 'imperative', 'imperative prop should survive reconnect');
    assert.equal(component.querySelector('.value').textContent, 'imperative');

    nextContainer.remove();
    assert(!container.isConnected);
  });

  test('View props - plain static object works without defineProps()', async () => {
    class PlainDeclaration extends Component(HTMLElement) {
      static props = {label: String, count: Number};

      render() {
        return html`<span>{this.props.label}:{this.props.count}</span>`;
      }
    }

    const {component, cleanup} = await createTestComponent(PlainDeclaration, {
      setup(element) {
        element.setAttribute('label', 'plain');
        element.setAttribute('count', '7');
      },
    });

    assert.equal(component.props.label, 'plain');
    assert.equal(component.props.count, 7);
    assert.equal(component.querySelector('span').textContent, 'plain:7');

    cleanup();
  });

  test('View props - component without a schema keeps legacy behavior', async () => {
    class PlainProps extends Component(HTMLElement) {
      render() {
        return html`<span>{this.state.value}</span>`;
      }
    }

    assert.deepEqual(PlainProps.observedAttributes, []);

    const {component, cleanup} = await createTestComponent(PlainProps);
    assert.equal(component.props, undefined);
    cleanup();
  });
};
