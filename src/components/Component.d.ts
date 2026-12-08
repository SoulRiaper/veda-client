import Model from '../Model.js';

export function html(strings: TemplateStringsArray, ...values: any[]): string;
export function raw(strings: TemplateStringsArray, ...values: any[]): string;
export function safe(value: any): string | string[];

export interface ComponentState<M extends Model = Model> {
  model?: M;
  [key: string]: any;
}

export type DebouncedFunction<F extends (...args: any[]) => any> =
  ((...args: Parameters<F>) => void) & {cancel(): void};

export interface ComponentControllerContext<M extends Model = Model> {
  props: Record<string, any>;
  element: HTMLElement & ComponentInstance<M>;
  readonly model: M | undefined;
  effect(fn: () => void): () => void;
  watch<T>(
    getter: () => T,
    callback: (newValue: T, oldValue: T | undefined) => void,
    options?: {immediate?: boolean},
  ): () => void;
  onCleanup(fn: () => void): () => void;
  listen(target: EventTarget, event: string, handler: EventListener): EventListener;
  debounce<F extends (...args: any[]) => any>(fn: F, wait?: number): DebouncedFunction<F>;
}

export type ComponentController<M extends Model = Model> =
  | ((context: ComponentControllerContext<M>) => unknown)
  | {
      setup(context: ComponentControllerContext<M>): unknown;
      dispose?(): void;
    };

export interface ComponentInstance<M extends Model = Model> {
  state: ComponentState<M>; // Reactive state object with typed model
  model?: M; // Direct model access (alternative to state.model)
  template?: string;
  rendered: Promise<void>;
  refs: Record<string, Element | undefined>;
  context: Record<string, any>;
  /** Read-only view over declared `static props`, backed by `state`. */
  props?: Record<string, any>;

  connectedCallback(): Promise<void>;
  disconnectedCallback(): Promise<void>;
  renderedCallback(): void;

  added(): void | Promise<void>;
  pre(): void | Promise<void>;
  render(): string | Promise<string> | undefined;
  post(fragment?: DocumentFragment): void | Promise<void>;
  removed(): void | Promise<void>;

  update(): Promise<void>;
  populate(): Promise<void>;

  // Reactive methods
  effect(fn: () => void): () => void;
  watch<T>(getter: () => T, callback: (newValue: T, oldValue: T | undefined) => void, options?: { immediate?: boolean }): () => void;

  /** Attach a controller; it receives props, model and lifecycle helpers. */
  addController<T = unknown>(controller: ComponentController<M>): T;

  // Internal helper method
  _findParentComponent(): HTMLElement | null;
  _cleanupAllEventListeners(): void;
  _getRenderEffectsCount(): number;
  _extractRenderEffects(startIndex: number): Array<() => void>;
  _getEventListenersCount(): number;
  _extractEventListeners(startIndex: number): Array<{node: EventTarget; eventName: string; handler: EventListener}>;
  _stopEventListeners(listeners?: Array<{node: EventTarget; eventName: string; handler: EventListener}>): void;
}

export interface ComponentConstructor {
  new (): HTMLElement & ComponentInstance;
  tag: string;
  toString(): string;
}

export default function Component(
  ElementClass?: any,
  ModelClass?: any
): ComponentConstructor;

// Re-export reactive utilities
export function reactive<T extends object>(target: T): T;
export function effect(fn: () => void, options?: { lazy?: boolean; scheduler?: (effect: () => void) => void; computed?: boolean }): () => void;

