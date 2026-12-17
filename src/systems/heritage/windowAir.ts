import * as THREE from 'three';
import { mulberry32 } from '../../core/random';
import { CABIN } from '../../core/constants';
import { U } from '../../core/uniforms';
import { LATE_LAYER } from '../glassPass';

type Inputs = {
  inv: THREE.IUniform<THREE.Matrix4>;
  lamps: THREE.IUniform<THREE.Vector4[]>;
  colours: THREE.IUniform<THREE.Color[]>;
  blind: THREE.IUniform<number>;
  gain: THREE.IUniform<number>;
};

// Integrate a homogeneous, optically thin shaft only over the part of the view
// ray inside the projected aperture. All distances below are in carriage metres.
export function windowAir(root: THREE.Group, inputs: Inputs, pane: THREE.Vector3,
  half: THREE.Vector2, radius: number, table: THREE.Vector4, tableY: number, high: boolean) {
  const uniforms = {
    ...inputs, pane: {value: pane}, extent: {value: half}, corner: {value: radius},
    tableBox: {value: table}, tableY: {value: tableY}, clockSec: U.uTime,
    sceneDepth: {value: null as THREE.Texture | null}, invProjection: {value: new THREE.Matrix4()},
  };
  const shared = /* glsl */ `
    uniform mat4 inv;
    uniform vec4 lamps[4], tableBox;
    uniform vec3 colours[4], pane;
    uniform vec2 extent;
    uniform float blind, gain, corner, tableY;
    vec3 incoming(vec3 p, vec3 light, int i) {
      vec3 d = light - p;
      float t = (pane.x-p.x)/max(d.x,0.001);
      vec3 hit = p+t*d;
      vec2 q = abs(hit.zy-pane.zy)-extent+corner;
      float edge = length(max(q,0.0))+min(max(q.x,q.y),0.0)-corner;
      float pen = clamp(clamp(0.08*lamps[i].w,0.25,1.4)*t/max(1.0-t,0.001),0.025,0.12);
      float mask = (1.0-smoothstep(-pen,pen,edge))*(1.0-smoothstep(blind-0.01,blind+0.01,hit.y));
      if (p.y<tableY && hit.y>tableY) {
        vec2 h = mix(p.xz,hit.xz,(tableY-p.y)/(hit.y-p.y));
        vec2 g = min(h-tableBox.xz,tableBox.yw-h);
        mask *= 1.0-smoothstep(-0.02,0.02,min(g.x,g.y));
      }
      float dist = dot(d,d)/max(0.0001,lamps[i].w*lamps[i].w);
      return colours[i]*gain*mask*(1.0-smoothstep(9.0,16.0,dist))/(1.0+dist);
    }
  `;
  const volume = new THREE.ShaderMaterial({
    uniforms, transparent:true, depthWrite:false, depthTest:false, blending:THREE.AdditiveBlending,
    vertexShader: `varying vec2 screenUV;
      void main(){screenUV=position.xy*0.5+0.5;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: shared + /* glsl */ `
      varying vec2 screenUV;
      uniform sampler2D sceneDepth;
      uniform mat4 invProjection;
      // Clip a ray against a half-space where a + b*t >= 0.
      void clipAir(inout vec2 seg,float a,float b) {
        if(abs(b)<1e-6) { if(a<0.0) seg.y=-1.0; return; }
        if(b>0.0) seg.x=max(seg.x,-a/b); else seg.y=min(seg.y,-a/b);
      }
      void main() {
        vec4 v=invProjection*vec4(screenUV*2.0-1.0,texture2D(sceneDepth,screenUV).x*2.0-1.0,1.0);
        vec3 eye=(inv*vec4(cameraPosition,1.0)).xyz;
        vec3 ray=mat3(inv)*vec3((vec4(v.xyz/v.w,0.0)*viewMatrix).xyz);
        vec2 span=vec2(0.0,min(length(ray),5.0));
        ray=normalize(ray);
        clipAir(span,pane.x-eye.x,-ray.x);
        vec3 sum=vec3(0.0);
        for(int i=0;i<4;i++){
          if(dot(colours[i],vec3(1.0))<0.0001) continue;
          vec3 l=(inv*vec4(lamps[i].xyz,1.0)).xyz;
          float dx=l.x-pane.x;
          if(dx<0.001) continue;
          vec2 seg=span;
          // Project both ends of each window interval away from the source.
          vec2 lo=pane.zy-extent, hi=min(pane.zy+extent,vec2(100.0,blind));
          vec2 m=(lo-l.zy)/dx, n=(hi-l.zy)/dx;
          vec2 a=eye.zy-lo-m*(pane.x-eye.x), b=ray.zy+m*ray.x;
          vec2 c=hi+n*(pane.x-eye.x)-eye.zy, d=-ray.zy-n*ray.x;
          clipAir(seg,a.x,b.x);clipAir(seg,a.y,b.y);
          clipAir(seg,c.x,d.x);clipAir(seg,c.y,d.y);
          if(seg.y<=seg.x) continue;
          vec3 p=eye+ray*(0.5*(seg.x+seg.y));
          float facing=max(0.0,dot(ray,normalize(l-p)));
          sum+=incoming(p,l,i)*(seg.y-seg.x)*(0.012+0.018*facing*facing);
        }
        gl_FragColor=vec4(sum,1.0);
      }`,
  });
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(2,2),volume);
  const random = mulberry32(1729);
  const count = high ? 480 : 220;
  const xyz = new Float32Array(count*3);
  for(let i=0;i<count;i++) {
    xyz[i*3]=CABIN.xCorridor+0.08+random()*(CABIN.xOuter-CABIN.xCorridor-0.16);
    xyz[i*3+1]=CABIN.floorY+0.1+random()*(CABIN.ceilingY-CABIN.floorY-0.2);
    xyz[i*3+2]=(random()-0.5)*(CABIN.zMax-CABIN.zMin-0.2);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(xyz,3));
  const dust=new THREE.Points(geo,new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader: shared + /* glsl */ `
      uniform float clockSec;
      varying vec3 tint;
      void main(){
        float phase=position.x*27.0+position.z*19.0;
        vec3 p=position+vec3(0.05*sin(clockSec*.37+phase),0.07*cos(clockSec*.29+phase),0.06*sin(clockSec*.21+phase));
        tint=vec3(0.);
        for(int i=0;i<4;i++){
          if(dot(colours[i],vec3(1.0))<0.0001) continue;
          vec3 l=(inv*vec4(lamps[i].xyz,1.)).xyz;
          if(l.x>pane.x) tint+=incoming(p,l,i);
        }
        vec4 v=modelViewMatrix*vec4(p,1.);
        tint*=smoothstep(.15,.55,-v.z)*.32;
        gl_Position=projectionMatrix*v;
        gl_PointSize=clamp(2.4/max(.1,-v.z),1.2,3.8);
      }`,
    fragmentShader: `varying vec3 tint;
      void main(){vec2 p=gl_PointCoord-.5;gl_FragColor=vec4(tint,1.-smoothstep(.0,.25,dot(p,p)));}`,
  }));
  for (const obj of [shaft,dust]) {
    obj.layers.set(LATE_LAYER);
    obj.frustumCulled=false;
    obj.renderOrder=9;
    obj.visible=false;
    root.add(obj);
  }
  return (depth: THREE.Texture | null, camera: THREE.PerspectiveCamera) => {
    uniforms.sceneDepth.value=depth;
    uniforms.invProjection.value.copy(camera.projectionMatrixInverse);
    shaft.visible=dust.visible=!!depth && inputs.blind.value>pane.y-half.y+0.015 &&
      inputs.colours.value.some(c=>c.r+c.g+c.b>0.0001);
  };
}
