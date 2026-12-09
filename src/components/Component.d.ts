import Model from '../Model.js';
import type {
  Controller,
  ControllerArgsOf,
  ControllerCleanup,
  ControllerReturn,
} from '../controllers/runtime.js';

export function html(strings: TemplateStringsArray, ...values: any[]): string;
export function raw(strings: TemplateStringsArray, ...values: any[]): string;
export function safe(value: any): string | string[];

export interface ComponentState<M extends Model = Model> {
  model?: M;
  [key: string]: any;
}

export interface ComponentInstance<M extends Model = Model> {
  state: ComponentState<M>; // Reactive state object with typed model
  model?: M; // Direct model access (alternative to state.model)
  props?: Record<string, any>;
  template?: string;
  rendered: Promise<void>;
  refs: Record<string, Element | undefined>;
  context: Record<string, any>;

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
  effect(fn: () => void, options?: Record<string, any>): () => void;
  watch<T>(getter: () => T, callback: (newValue: T, oldValue: T | undefined) => void, options?: { immediate?: boolean }): () => void;

  // Controllers and connection-scoped cleanup
  addController<T extends Controller<any, any, any>>(
    controller: T,
    args?: ControllerArgsOf<T>
  ): ControllerReturn<T> | undefined;
  removeController(controller: unknown): boolean;
  addCleanup(fn: ControllerCleanup): ControllerCleanup;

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
  /** Controllers instantiated per component on every connect. */
  controllers?: readonly Controller<any, any>[] | Controller<any, any>;
  toString(): string;
}

export default function Component(
  ElementClass?: any,
  ModelClass?: any
): ComponentConstructor;

// Re-export reactive utilities
export function reactive<T extends object>(target: T): T;
export function effect(fn: () => void, options?: { lazy?: boolean; scheduler?: (effect: () => void) => void; computed?: boolean }): () => void;

