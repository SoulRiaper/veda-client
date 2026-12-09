import {computed, reactive} from '../Reactive.js';

const warnReadOnly = (key) => {
  console.warn(`controller output "${String(key)}" is read-only; use an action`);
};

/**
 * Build a read-only controller output over private reactive state.
 *
 * Only explicitly declared members are exposed: `values`, `computed` and
 * `actions`. State keys are never exposed implicitly.
 *
 *   const state = reactive({query: '', items: []});
 *   return compose(state, {
 *     values: {
 *       query: () => state.query,
 *       items: () => state.items,
 *     },
 *     computed: {
 *       count() { return state.items.length; },
 *     },
 *     actions: {
 *       setQuery(value) { state.query = value; },
 *     },
 *   });
 *
 * @param {object} state
 * @param {{values?: object, computed?: object, actions?: object}} [output]
 * @returns {object}
 */
export function compose(state, output = {}) {
  const internal = state && state.__isReactive ? state : reactive(state ?? {});
  const valuesMap = output.values ?? {};
  const computedMap = output.computed ?? {};
  const actionsMap = output.actions ?? {};
  const cells = new Map();
  const target = Object.create(null);
  Object.defineProperty(target, '__isReactive', {value: true});
  let facade;
  let disposed = false;

  for (const [key, getter] of Object.entries(valuesMap)) {
    if (typeof getter !== 'function') {
      throw new TypeError(`compose: value "${key}" must be a getter function`);
    }

    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: false,
      get() {
        if (disposed) return undefined;
        return getter.call(facade, internal);
      },
    });
  }

  for (const [key, declaration] of Object.entries(computedMap)) {
    const getter = typeof declaration === 'function' ? declaration : declaration?.get;
    const options = typeof declaration === 'function' ? undefined : declaration?.options;

    if (typeof getter !== 'function') {
      throw new TypeError(`compose: computed "${key}" must be a getter function`);
    }

    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: false,
      get() {
        if (disposed) return undefined;
        let cell = cells.get(key);
        if (!cell) {
          cell = computed(getter.bind(facade), options);
          cells.set(key, cell);
        }
        return cell.value;
      },
    });
  }

  Object.defineProperty(target, 'dispose', {
    enumerable: false,
    configurable: false,
    value() {
      if (disposed) return;
      disposed = true;
      for (const cell of cells.values()) cell.dispose();
      cells.clear();
    },
  });

  facade = new Proxy(target, {
    set(object, key) {
      warnReadOnly(key);
      return false;
    },
    deleteProperty(object, key) {
      warnReadOnly(key);
      return false;
    },
    defineProperty(object, key) {
      warnReadOnly(key);
      return false;
    },
  });

  for (const [key, action] of Object.entries(actionsMap)) {
    const value = typeof action === 'function'
      ? (...actionArgs) => {
        if (disposed) return undefined;
        return action.apply(facade, actionArgs);
      }
      : action;

    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: false,
      writable: false,
      value,
    });
  }

  return facade;
}
