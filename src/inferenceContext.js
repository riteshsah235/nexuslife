// Trusted runtime attribution, never IDs supplied by source/model text.
import {AsyncLocalStorage} from 'node:async_hooks';
const scope=new AsyncLocalStorage();
export const withInferenceContext=(context,work)=>scope.run(Object.freeze({...context}),work);
export const inferenceContext=()=>scope.getStore();
