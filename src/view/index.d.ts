import type {ComponentConstructor} from '../components/Component.js';

export type {
  ComponentInstance,
  ComponentController,
  ComponentControllerContext,
  DebouncedFunction,
} from '../components/Component.js';

export type {
  PropConstructor,
  PropOptions,
  PropDeclaration,
  PropSchema,
  PropValue,
  PropValueOfConstructor,
  InferProps,
} from './props.js';

export declare function Component(
  ElementClass?: any,
  ModelClass?: any
): ComponentConstructor;
export declare const defineComponent: typeof Component;

export {defineProps, setPropsReporter} from './props.js';
