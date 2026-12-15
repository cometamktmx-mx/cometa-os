import type {CSSProperties} from 'react';
import {parseDesign,type ElementDesign} from './design-contract';
import type {Appearance} from './contract';

// Revalidate at the presentation boundary; never interpolate untrusted CSS.
export function movementDesignStyle(value:ElementDesign|undefined):CSSProperties|undefined {
 if(!value)return undefined;
 try {
  const d=parseDesign({hero:value}).hero!;
  return {
   ...(d.background?{'--movement-design-bg':d.background}:{}),
   ...(d.color?{'--movement-design-color':d.color}:{}),
   ...(d.font!=='inherit'?{'--movement-design-font':d.font==='editorial'?"Georgia,serif":"Arial,sans-serif"}:{}),
   '--movement-design-title':d.titleSize+'px','--movement-design-title-mobile':d.mobileTitleSize+'px',
   '--movement-design-text':d.textSize+'px','--movement-design-text-mobile':d.mobileTextSize+'px',
   '--movement-design-padding':d.padding+'px','--movement-design-padding-mobile':d.mobilePadding+'px',
   '--movement-design-align':d.align,'--movement-design-columns':d.columns,'--movement-design-columns-mobile':d.mobileColumns,
   ...(d.buttonColor?{'--movement-design-button-bg':d.buttonColor}:{}),
   ...(d.buttonText?{'--movement-design-button-color':d.buttonText}:{}),
   '--movement-design-button-radius':d.buttonRadius+'px',
  } as CSSProperties;
 } catch { return undefined; }
}
export type MovementImageLayout = {mobileImage?:string;x:number;y:number;mobileX:number;mobileY:number};
export function movementImageLayout(path:string, layouts:Appearance['mediaLayout'], image:(path:string|undefined)=>string|undefined):MovementImageLayout|undefined {
 const raw=layouts?.[path];
 if(!raw||![raw.x,raw.y,raw.mobileX,raw.mobileY].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100))return undefined;
 return {x:raw.x,y:raw.y,mobileX:raw.mobileX,mobileY:raw.mobileY,mobileImage:image(raw.mobileImage)};
}
export function movementImageStyle(layout:MovementImageLayout|undefined):CSSProperties|undefined {
 return layout?({'--movement-image-x':layout.x+'%','--movement-image-y':layout.y+'%','--movement-image-mobile-x':layout.mobileX+'%','--movement-image-mobile-y':layout.mobileY+'%'} as CSSProperties):undefined;
}
