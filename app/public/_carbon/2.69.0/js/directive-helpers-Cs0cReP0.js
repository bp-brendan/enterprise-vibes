/**
* @license
*
* Copyright IBM Corp. 2019, 2026
*
* This source code is licensed under the Apache-2.0 license found in the
* LICENSE file in the root directory of this source tree.
*
* Also refer to the following links for third-party dependencies:
* https://www.npmjs.com/package/@floating-ui/core
* https://www.npmjs.com/package/@floating-ui/dom
* https://www.npmjs.com/package/@floating-ui/utils
* https://www.npmjs.com/package/@ibm/telemetry-js
* https://www.npmjs.com/package/@lit/context
* https://www.npmjs.com/package/@lit/reactive-element
* https://www.npmjs.com/package/lit
* https://www.npmjs.com/package/lit-element
* https://www.npmjs.com/package/lit-html
* https://www.npmjs.com/package/lodash-es
* https://www.npmjs.com/package/tslib
*/
import{c as e}from"./decorate-W3i5Af1P.js";
/**
* @license
* Copyright 2020 Google LLC
* SPDX-License-Identifier: BSD-3-Clause
*/const{I:t}=e,n=e=>e,r=e=>e.strings===void 0,i=()=>document.createComment(``),a=(e,r,a)=>{let o=e._$AA.parentNode,s=r===void 0?e._$AB:r._$AA;if(a===void 0){let n=o.insertBefore(i(),s),r=o.insertBefore(i(),s);a=new t(n,r,e,e.options)}else{let t=a._$AB.nextSibling,r=a._$AM,i=r!==e;if(i){let t;a._$AQ?.(e),a._$AM=e,a._$AP!==void 0&&(t=e._$AU)!==r._$AU&&a._$AP(t)}if(t!==s||i){let e=a._$AA;for(;e!==t;){let t=n(e).nextSibling;n(o).insertBefore(e,s),e=t}}}return a},o=(e,t,n=e)=>(e._$AI(t,n),e),s={},c=(e,t=s)=>e._$AH=t,l=e=>e._$AH,u=e=>{e._$AR(),e._$AA.remove()};export{o as a,r as i,u as n,a as o,c as r,l as t};