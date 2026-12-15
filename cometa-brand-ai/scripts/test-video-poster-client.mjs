// Isolated in-memory fakes; no video, image, upload, storage or network is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

let config, created, revoked, drawn, seekCount, releaseCount;
function reset(overrides={}) { config={width:1920,height:1080,duration:4,codecError:false,noEvents:false,loadThrows:false,seekThrows:false,blobThrows:false,blobNull:false,sizes:[20],...overrides};created=[];revoked=[];drawn=[];seekCount=0;releaseCount=0; }
class FakeVideo extends EventTarget {
  constructor(){super();this.videoWidth=config.width;this.videoHeight=config.height;this.duration=config.duration;this.readyState=0;this.src='';}
  load(){if(!this.src)return;if(config.loadThrows)throw Error('decoder');queueMicrotask(()=>{if(config.noEvents)return;if(config.codecError){this.dispatchEvent(new Event('error'));return;}this.dispatchEvent(new Event('loadedmetadata'));this.readyState=2;this.dispatchEvent(new Event('loadeddata'));});}
  set currentTime(value){if(config.seekThrows)throw Error('seek');this.time=value;seekCount++;queueMicrotask(()=>this.dispatchEvent(new Event('seeked')));}
  pause(){releaseCount++;}
  removeAttribute(name){if(name==='src')this.src='';}
}
class FakeCanvas {
  constructor(){this.width=0;this.height=0;}
  getContext(){return {drawImage:(video,x,y,width,height)=>drawn.push({video,x,y,width,height})};}
  toBlob(callback,type){assert.equal(type,'image/png');if(config.blobThrows)throw Error('canvas');if(config.blobNull){callback(null);return;}const size=config.sizes.shift()??20;callback(new Blob([new Uint8Array(size)],{type:'image/png'}));}
}
const urlApi={createObjectURL:()=>{const value=`blob:synthetic-${created.length}`;created.push(value);return value;},revokeObjectURL:value=>revoked.push(value)};
const module={exports:{}};
const source=fs.readFileSync('src/lib/pos/video-poster-client.ts','utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(js,{module,exports:module.exports,AbortController,Blob,File,Uint8Array,URL:urlApi,setTimeout,clearTimeout,document:{createElement:name=>name==='video'?new FakeVideo():new FakeCanvas()},require:path=>{assert.equal(path,'../../../packages/own-storefront/video-contract');return {MAX_STOREFRONT_VIDEO_BYTES:3_500_000};}});
const {extractLocalVideoPoster}=module.exports;
const file=new File([new Uint8Array(16)],'original.mp4',{type:'video/mp4'});

reset();let blob=await extractLocalVideoPoster(file);assert.equal(blob.type,'image/png');assert.equal(blob.size,20);assert.equal(drawn[0].width,1280);assert.equal(drawn[0].height,720);assert.equal(seekCount,1);assert.deepEqual(revoked,created);assert.equal(releaseCount,1);
reset({duration:.1});await extractLocalVideoPoster(file);assert.equal(seekCount,0);assert.deepEqual(revoked,created);
reset({sizes:[3_500_001,20]});blob=await extractLocalVideoPoster(file);assert.equal(blob.size,20);assert.equal(drawn.length,2);assert.ok(drawn[1].width<drawn[0].width);assert.deepEqual(revoked,created);
reset({codecError:true});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({loadThrows:true});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({seekThrows:true});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({duration:Infinity});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({width:9000,height:9000});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({blobNull:true});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({blobThrows:true});await assert.rejects(()=>extractLocalVideoPoster(file));assert.deepEqual(revoked,created);
reset({noEvents:true});await assert.rejects(()=>extractLocalVideoPoster(file,{timeoutMs:10}));assert.deepEqual(revoked,created);
reset({noEvents:true});const controller=new AbortController();const pending=extractLocalVideoPoster(file,{signal:controller.signal,timeoutMs:1000});controller.abort();await assert.rejects(()=>pending);assert.deepEqual(revoked,created);
reset();await assert.rejects(()=>extractLocalVideoPoster(new File([new Uint8Array(16)],'wrong.jpg',{type:'image/jpeg'})));assert.equal(created.length,0);
reset();await assert.rejects(()=>extractLocalVideoPoster(new File([new Uint8Array(3_500_001)],'large.mp4',{type:'video/mp4'})));assert.equal(created.length,0);
console.log('PASS local poster: frame readiness, dimensions, PNG bounds, short clip, codec/error/timeout/cancellation fallback and object URL cleanup. Synthetic in-memory fakes only.');
