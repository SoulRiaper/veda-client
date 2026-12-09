/**
 * Host-neutral controller runtime.
 *
 * No imports on purpose: a host provides `createContext(record)`, and the
 * runtime owns setup, cleanups, listeners and dispose. Controllers are either
 * a function `(args, ctx) => result` or an object with `setup(args, ctx)`.
 */

const noop = () => {};

/** @param {unknown} value @returns {boolean} */
export function isController(value) {
  if (typeof value === 'function') return true;
  return value != null
    && typeof value === 'object'
    && typeof value.setup === 'function';
}

function reportError(onError, phase, controller, error) {
  try {
    onError?.(error, phase, controller);
  } catch {
    // Never let a broken reporter stop teardown.
  }
}

function readArg(value, source) {
  if (typeof value === 'function') return value.call(source);
  if (value && typeof value === 'object' && value.__isComputed) return value.value;
  return value;
}

/**
 * Read-only reactive view over controller arguments. Getter functions and
 * computed values are resolved on access, so reads inside effect/computed stay
 * reactive.
 */
function createArgs(source) {
  if (source == null) return Object.freeze(Object.create(null));
  if (typeof source !== 'object') {
    throw new TypeError('addController() args must be an object');
  }

  const target = Object.create(null);
  for (const key of Object.keys(source)) {
    Object.defineProperty(target, key, {
      enumerable: true,
      configurable: true,
      get() {
        return readArg(source[key], source);
      },
    });
  }

  return new Proxy(target, {
    get(object, key, receiver) {
      if (Reflect.has(object, key)) return Reflect.get(object, key, receiver);
      return readArg(source[key], source);
    },
    set(object, key) {
      console.warn(`controller args "${String(key)}" are read-only`);
      return false;
    },
    deleteProperty(object, key) {
      console.warn(`controller args "${String(key)}" are read-only`);
      return false;
    },
    has(object, key) {
      return Reflect.has(object, key) || key in source;
    },
    ownKeys() {
      return Reflect.ownKeys(source);
    },
    getOwnPropertyDescriptor(object, key) {
      return Reflect.getOwnPropertyDescriptor(object, key)
        ?? {enumerable: true, configurable: true};
    },
  });
}

/**
 * @param {object} [options]
 * @param {(record: object) => object} [options.createContext]
 * @param {(error: unknown, phase: string, controller: unknown) => void} [options.onError]
 */
export function createControllerRuntime(options = {}) {
  const { createContext } = options;
  const onError = typeof options.onError === 'function'
    ? options.onError
    : (error, phase, controller) => {
      console.error(`Error during controller ${phase}:`, error, controller);
    };
  /** @type {object[]} */
  const records = [];

  function disposeRecord(record) {
    if (!record || record.disposed) return;
    record.disposed = true;

    const cleanups = record.cleanups.splice(0);
    for (let i = cleanups.length - 1; i >= 0; i--) {
      try {
        cleanups[i]();
      } catch (error) {
        reportError(onError, 'cleanup', record.controller, error);
      }
    }

    const listeners = record.listeners.splice(0);
    for (const { target, event, handler, listenerOptions } of listeners) {
      try {
        target.removeEventListener(event, handler, listenerOptions);
      } catch (error) {
        reportError(onError, 'cleanup', record.controller, error);
      }
    }

    const disposers = [record.resultDispose, record.definitionDispose];
    for (const dispose of disposers) {
      if (typeof dispose !== 'function') continue;
      try {
        dispose();
      } catch (error) {
        reportError(onError, 'dispose', record.controller, error);
      }
    }

    const index = records.indexOf(record);
    if (index !== -1) records.splice(index, 1);
  }

  function remove(target) {
    if (target == null) return false;
    const record = records.find((item) =>
      item === target
      || item.controller === target
      || item.instance === target
      || item.result === target
    );
    if (!record) return false;
    disposeRecord(record);
    return true;
  }

  /** @param {unknown} controller @param {object} [args] @returns {unknown} */
  function add(controller, args) {
    if (!isController(controller)) {
      throw new TypeError(
        'addController() expects a function or an object with a setup() method'
      );
    }

    const isObject = typeof controller === 'object';
    // Own state per registration; methods and defaults stay on the definition.
    const instance = isObject ? Object.create(controller) : undefined;
    const controllerArgs = createArgs(args);

    const record = {
      controller,
      instance,
      result: undefined,
      resultDispose: null,
      definitionDispose: null,
      context: null,
      args: controllerArgs,
      cleanups: [],
      listeners: [],
      disposed: false,
    };

    record.onCleanup = (fn) => {
      if (typeof fn !== 'function') return noop;
      if (record.disposed) {
        try {
          fn();
        } catch (error) {
          reportError(onError, 'cleanup', controller, error);
        }
        return noop;
      }
      record.cleanups.push(fn);
      return fn;
    };

    record.listen = (target, event, handler, listenerOptions) => {
      if (!target || typeof target.addEventListener !== 'function') {
        throw new TypeError('controller context.listen() expects an EventTarget');
      }
      target.addEventListener(event, handler, listenerOptions);
      if (record.disposed) {
        target.removeEventListener(event, handler, listenerOptions);
        return handler;
      }
      record.listeners.push({ target, event, handler, listenerOptions });
      return handler;
    };

    const hostContext = createContext ? createContext(record) : {};
    const context = Object.create(null);
    if (hostContext) {
      // Preserve getters so effects track model/props/refs lazily.
      Object.defineProperties(context, Object.getOwnPropertyDescriptors(hostContext));
    }
    Object.defineProperties(context, {
      onCleanup: {value: record.onCleanup, enumerable: true, writable: true, configurable: true},
      listen: {value: record.listen, enumerable: true, writable: true, configurable: true},
    });
    record.context = context;

    records.push(record);

    let result;
    try {
      result = isObject
        ? instance.setup(controllerArgs, context)
        : controller(controllerArgs, context);
    } catch (error) {
      disposeRecord(record);
      throw error;
    }

    record.result = result;

    if (typeof result === 'function') {
      record.resultDispose = result;
    } else if (result != null && typeof result === 'object' && typeof result.dispose === 'function') {
      record.resultDispose = () => result.dispose();
    }

    if (isObject && typeof instance.dispose === 'function' && result !== instance) {
      record.definitionDispose = () => instance.dispose();
    }

    return result;
  }

  function disposeAll() {
    for (let i = records.length - 1; i >= 0; i--) {
      disposeRecord(records[i]);
    }
  }

  return {
    add,
    remove,
    dispose: remove,
    disposeAll,
    get size() {
      return records.length;
    },
    get controllers() {
      return records.map((record) => record.controller);
    },
  };
}

/** Identity helper for types and declarative definitions. */
export function defineController(controller) {
  if (!isController(controller)) {
    throw new TypeError(
      'defineController() expects a function or an object with a setup() method'
    );
  }
  return controller;
}
