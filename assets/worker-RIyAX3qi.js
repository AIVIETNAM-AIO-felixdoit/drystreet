function e(e,t,n,r){let i=r/e.dx,a=[];for(let r=Math.max(1,Math.floor(n-i));r<=Math.min(e.n-2,Math.ceil(n+i));r++)for(let o=Math.max(1,Math.floor(t-i));o<=Math.min(e.n-2,Math.ceil(t+i));o++){let s=r*e.n+o;Math.hypot(o-t,r-n)<=i&&!e.building[s]&&!e.water[s]&&!e.road[s]&&a.push(s)}return a}function t(e,t){let n=Math.round(t.ax),r=Math.round(t.ay),i=Math.round(t.bx),a=Math.round(t.by),o=Math.abs(i-n),s=Math.abs(a-r),c=Math.sign(i-n),l=Math.sign(a-r),u=[],d=()=>{n>=0&&r>=0&&n<e.n&&r<e.n&&!e.water[r*e.n+n]&&u.push(r*e.n+n)};d();for(let e=0,t=0;e<o||t<s;)(.5+e)*s<(.5+t)*o?(n+=c,e++):(r+=l,t++),d();return u}const n=e=>e.kind===`wall`?{...e,ax:e.ax/2-.25,ay:e.ay/2-.25,bx:e.bx/2-.25,by:e.by/2-.25}:{...e,x:e.x/2-.25,y:e.y/2-.25},r=9.81,i=1/36e5,a=/* @__PURE__ */ new Float64Array(20002);for(let e=0;e<a.length;e++)a[e]=(e/1e3)**(7/3);function o(n,r,a){let o=n.n*n.n,s=new Float64Array(o),c=new Float64Array(o);for(let e=0;e<o;e++)s[e]=n.ground[e]+(n.building[e]?4:0),c[e]=(a??(n.building[e]?0:n.green[e]?25:12))*i;for(let t of r){if(t.kind===`pond`)for(let r of e(n,t.x,t.y,20))s[r]-=2.5;if(t.kind===`garden`)for(let r of e(n,t.x,t.y,24))c[r]=200*i}for(let e of r)if(e.kind===`wall`)for(let r of t(n,e))s[r]=Math.max(s[r],n.ground[r]+1.5);return{z:s,soak:c}}function s(e,t){let{start:n,cells:r}=function(e){let{n:t,building:n}=e,r=Array.from({length:e.buildingCount},()=>[]);for(let e=1;e<t-1;e++)for(let i=1;i<t-1;i++){let a=e*t+i;if(n[a])continue;let o=n[a-1],s=n[a+1],c=n[a-t],l=n[a+t];o&&r[o-1].push(a),s&&s!==o&&r[s-1].push(a),c&&c!==o&&c!==s&&r[c-1].push(a),l&&l!==o&&l!==s&&l!==c&&r[l-1].push(a)}let i=new Int32Array(e.buildingCount+1);return r.forEach((e,t)=>i[t+1]=i[t]+e.length),{start:i,cells:Int32Array.from(r.flat())}}(e),i=new Float32Array(e.buildingCount);for(let a=0;a<e.buildingCount;a++)for(let e=n[a];e<n[a+1];e++)i[a]=Math.max(i[a],t[r[e]]);return i}function c(e,t,n=[],c={}){let{n:u,dx:d}=e,f=u*u,p=c.seconds??4500,m=c.rainSeconds??2700,h=(c.manning??.04)**2,{z:g,soak:_}=o(e,n,c.soak),v=new Float64Array(f);c.initial&&v.set(c.initial);let y=new Float64Array(f),b=new Float64Array(f),x=new Float32Array(f),S=new Float32Array(f),C=new Float32Array(f),w=new Float32Array(f),T=[],E=0,D=0,O=0,k=0,A=0,j=d*d,M=0,N=0,P=.1,F=0;for(let e=0;e<f;e++)v[e]>P&&(P=v[e]);let I=(e,t,n,i)=>{let o=g[t]+v[t],s=g[n]+v[n],c=(o>s?o:s)-(g[t]>g[n]?g[t]:g[n]);if(c<=.002)return 0;let l=(e-r*c*i*(s-o)/d)/(1+r*i*h*Math.abs(e)/function(e){let t=e*1e3,n=t|0;return n>2e4?e**(7/3):a[n]+(a[n+1]-a[n])*(t-n)}(c)),u=Math.min(c*Math.sqrt(r*c),(l>0?v[t]:v[n])*d/(4*i));return l>u?l=u:l<-u&&(l=-u),l};for(;M<p-1e-6;){c.frames&&M>=F-1e-6&&(T.push(l(v)),F+=60);let n=Math.min(4,.6*d/Math.sqrt(r*P),p-M);c.frames&&F>M&&(n=Math.min(n,F-M));let a=M<m?t.rain*i*n:0,o=t.river*Math.min(1,M/m);for(let e=0;e<u;e++)for(let t=0,r=e*u;t<u;t++,r++)t<u-1&&(y[r]=I(y[r],r,r+1,n)),e<u-1&&(b[r]=I(b[r],r,r+u,n));P=.05;let s=n/d;for(let t=0;t<u;t++)for(let i=0,l=t*u;i<u;i++,l++){let d=i?y[l-1]:0,f=t?b[l-u]:0,p=v[l]+s*(d-y[l]+f-b[l]);if(p<0&&(p=0),e.water[l])D+=o-p,p=o;else{p+=a,E+=a;let e=Math.min(p,_[l]*n);if(p-=e,O+=e,!c.closed&&(i===0||t===0||i===u-1||t===u-1)){let e=p*Math.min(1,s*Math.sqrt(r*p));p-=e,k+=e}}v[l]=p,p>P&&(P=p),p>x[l]&&(x[l]=p);let m=(d+y[l])/2,h=(f+b[l])/2,g=m*m+h*h;g>S[l]&&(S[l]=g,C[l]=m,w[l]=h)}M+=n,N++}c.frames&&T.push(l(v));for(let e=0;e<f;e++)S[e]=Math.sqrt(S[e]),A+=v[e];let L={rain:E*j,river:D*j,soaked:O*j,left:k*j,stored:A*j};return{frames:T,peak:x,flux:S,fluxX:C,fluxY:w,buildingPeak:s(e,x),steps:N,balance:L}}function l(e){let t=new Uint16Array(e.length);for(let n=0;n<e.length;n++)t[n]=Math.min(65535,e[n]*1e3);return t}const u=`#version 300 es
precision highp float;
uniform highp sampler2D H, Q, B, R; // depth, face fluxes, bed level, record
uniform float dt, dx;
uniform int n;

layout(location = 0) out vec2 o;
float face(float q, float za, float ha, float zb, float hb) {
  float ea = za + ha, eb = zb + hb;
  float hf = max(ea, eb) - max(za, zb);
  if (hf <= 0.002) return 0.;
  float v = (q - ${r} * hf * dt * (eb - ea) / dx) / (1. + ${r} * dt * ${.04**2} * abs(q) / pow(hf, 7. / 3.));
  float cap = min(hf * sqrt(${r} * hf), (v > 0. ? ha : hb) * dx / (4. * dt));
  return clamp(v, -cap, cap);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n; // several cities can sit side by side in one texture
  float h = texelFetch(H, p, 0).r, z = texelFetch(B, p, 0).r;
  vec2 q = texelFetch(Q, p, 0).rg;
  ivec2 e = p + ivec2(1, 0), s = p + ivec2(0, 1);
  o.x = l.x < n - 1 ? face(q.x, z, h, texelFetch(B, e, 0).r, texelFetch(H, e, 0).r) : 0.;
  o.y = l.y < n - 1 ? face(q.y, z, h, texelFetch(B, s, 0).r, texelFetch(H, s, 0).r) : 0.;
}`,d=`#version 300 es
precision highp float;
uniform highp sampler2D H, Q, B, R; // depth, face fluxes, bed level, record
uniform float dt, dx;
uniform int n;

uniform highp sampler2D K; // soak rate, is water
layout(location = 0) out float o;
uniform float rain, stage;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n;
  vec2 q = texelFetch(Q, p, 0).rg, k = texelFetch(K, p, 0).rg;
  float w = l.x > 0 ? texelFetch(Q, p - ivec2(1, 0), 0).r : 0.;
  float u = l.y > 0 ? texelFetch(Q, p - ivec2(0, 1), 0).g : 0.;
  if (k.g > .5) { o = stage; return; }
  float d = max(0., texelFetch(H, p, 0).r + dt / dx * (w - q.x + u - q.y)) + rain;
  d -= min(d, k.r * dt);
  if (l.x == 0 || l.y == 0 || l.x == n - 1 || l.y == n - 1) d -= d * min(1., dt / dx * sqrt(${r} * d));
  o = d;
}`;var f=class e{gl;flux;depth;record;vao;constructor(e){this.gl=e,this.flux=this.program(u),this.depth=this.program(d),this.record=this.program(`#version 300 es
precision highp float;
uniform highp sampler2D H, Q, B, R; // depth, face fluxes, bed level, record
uniform float dt, dx;
uniform int n;

layout(location = 0) out vec4 o; // deepest, fastest flow (x, y), unused
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n;
  vec4 r = texelFetch(R, p, 0);
  vec2 q = texelFetch(Q, p, 0).rg;
  float w = l.x > 0 ? texelFetch(Q, p - ivec2(1, 0), 0).r : 0.;
  float u = l.y > 0 ? texelFetch(Q, p - ivec2(0, 1), 0).g : 0.;
  vec2 v = vec2(w + q.x, u + q.y) / 2.;
  o = vec4(max(r.r, texelFetch(H, p, 0).r), dot(v, v) > dot(r.gb, r.gb) ? v : r.gb, 0);
}`),this.vao=e.createVertexArray()}static create(){try{let t=new OffscreenCanvas(1,1).getContext(`webgl2`,{powerPreference:`high-performance`});return!t||!t.getExtension(`EXT_color_buffer_float`)?null:new e(t)}catch{return null}}program(e){let t=this.gl,n=t.createProgram();for(let[r,i]of[[t.VERTEX_SHADER,`#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.), 0, 1); }`],[t.FRAGMENT_SHADER,e]]){let e=t.createShader(r);if(t.shaderSource(e,i),t.compileShader(e),!t.getShaderParameter(e,t.COMPILE_STATUS))throw Error(t.getShaderInfoLog(e)??`shader`);t.attachShader(n,e)}if(t.linkProgram(n),!t.getProgramParameter(n,t.LINK_STATUS))throw Error(t.getProgramInfoLog(n)??`link`);return{p:n,u:e=>t.getUniformLocation(n,e)}}texture(e,t,n,r=null){let i=this.gl,[a,o]=n===1?[i.R32F,i.RED]:n===2?[i.RG32F,i.RG]:[i.RGBA32F,i.RGBA],s=i.createTexture();i.activeTexture(i.TEXTURE7),i.bindTexture(i.TEXTURE_2D,s),i.texImage2D(i.TEXTURE_2D,0,a,e,t,0,o,i.FLOAT,r);for(let e of[i.TEXTURE_MIN_FILTER,i.TEXTURE_MAG_FILTER])i.texParameteri(i.TEXTURE_2D,e,i.NEAREST);for(let e of[i.TEXTURE_WRAP_S,i.TEXTURE_WRAP_T])i.texParameteri(i.TEXTURE_2D,e,i.CLAMP_TO_EDGE);return i.bindTexture(i.TEXTURE_2D,null),s}target(e){let t=this.gl,n=t.createFramebuffer();return t.bindFramebuffer(t.FRAMEBUFFER,n),t.framebufferTexture2D(t.FRAMEBUFFER,t.COLOR_ATTACHMENT0,t.TEXTURE_2D,e,0),n}simulate(e,t,n,a={}){let c=this.gl,{n:l,dx:u}=e,d=l*l,f=Math.ceil(Math.sqrt(n.length)),p=Math.ceil(n.length/f),m=f*l,h=p*l,g=n.map((e,t)=>Math.floor(t/f)*l*m+t%f*l),_=(e,t)=>g[e]+(t/l|0)*m+t%l,v=1/0;for(let t of e.ground)v=Math.min(v,t);let y=new Float32Array(m*h),b=new Float32Array(m*h*2);n.forEach((t,n)=>{let{z:r,soak:i}=o(e,t);for(let t=0;t<d;t++){let a=_(n,t);y[a]=r[t]-v,b[a*2]=i[t],b[a*2+1]=e.water[t]}});let x=[1,1,2,2,4,4].map(e=>this.texture(m,h,e));x.push(this.texture(m,h,1,y),this.texture(m,h,2,b));let S=x.slice(0,6).map(e=>this.target(e));x.forEach((e,t)=>{c.activeTexture(c.TEXTURE0+t),c.bindTexture(c.TEXTURE_2D,e)}),c.viewport(0,0,m,h),c.bindVertexArray(this.vao);let[C,w,T]=[this.flux,this.depth,this.record].map(({p:e,u:t})=>(c.useProgram(e),c.uniform1i(t(`B`),6),c.uniform1i(t(`K`),7),c.uniform1i(t(`n`),l),c.uniform1f(t(`dx`),u),{p:e,H:t(`H`),Q:t(`Q`),R:t(`R`),dt:t(`dt`),rain:t(`rain`),stage:t(`stage`)})),E=0,D=0,O=0,k=(e,t)=>{c.useProgram(e.p),c.uniform1i(e.H,E),c.uniform1i(e.Q,2+D),e===T&&c.uniform1i(e.R,4+O),c.bindFramebuffer(c.FRAMEBUFFER,S[t]),c.drawArrays(c.TRIANGLES,0,3)},A=new Float32Array(m*h),j=a.seconds??4500,M=n.map(()=>a.frames?[new Uint16Array(d)]:[]),N=.05,P=0;for(let e=0;e<j-.001;){let o=Math.min(60,j-e),s=t.river/2700*60,l=Math.ceil(o/Math.min(4,.6*u/Math.sqrt(r*(N*1.1+s+.15)))),f=o/l;c.useProgram(C.p),c.uniform1f(C.dt,f),c.useProgram(w.p),c.uniform1f(w.dt,f),c.uniform1f(w.rain,e<2699.999?t.rain*i*f:0);for(let n=0;n<l;n++)k(C,3-D),D=1-D,c.useProgram(w.p),c.uniform1f(w.stage,t.river*Math.min(1,(e+n*f)/2700)),k(w,1-E),E=1-E,(++P%6==0||n===l-1)&&(k(T,5-O),O=1-O);e+=o,c.bindFramebuffer(c.FRAMEBUFFER,S[E]),c.readPixels(0,0,m,h,c.RED,c.FLOAT,A),N=.05;for(let e=0;e<A.length;e++)A[e]>N&&(N=A[e]);a.frames&&n.forEach((e,t)=>{let n=new Uint16Array(d);for(let e=0;e<d;e++)n[e]=Math.min(65535,A[_(t,e)]*1e3);M[t].push(n)})}let F=new Float32Array(m*h*4);c.bindFramebuffer(c.FRAMEBUFFER,S[4+O]),c.readPixels(0,0,m,h,c.RGBA,c.FLOAT,F);for(let e of x)c.deleteTexture(e);for(let e of S)c.deleteFramebuffer(e);return n.map((t,n)=>{let r=e=>{let t=new Float32Array(d);for(let r=0;r<d;r++)t[r]=e(_(n,r)*4);return t},i=r(e=>F[e]);return{frames:M[n],peak:i,flux:r(e=>Math.hypot(F[e+1],F[e+2])),fluxX:r(e=>F[e+1]),fluxY:r(e=>F[e+2]),buildingPeak:s(e,i),steps:P,balance:{rain:0,river:0,soaked:0,left:0,stored:0}}})}};let p,m,h;self.onmessage=e=>{let t=e.data;if(t.terrain){m=t.terrain,h=function(e){let t=e.n>>1,n=t*t,r={n:t,dx:e.dx*2,ground:new Float32Array(n),building:new Int32Array(n),buildingCount:e.buildingCount,water:new Uint8Array(n),road:new Uint8Array(n),green:new Uint8Array(n)};for(let n=0;n<t;n++)for(let i=0;i<t;i++){let a=n*t+i,o=[0,1,e.n,e.n+1].map(t=>2*n*e.n+2*i+t),s=e=>o.reduce((t,n)=>t+ +!!e[n],0);r.ground[a]=o.reduce((t,n)=>t+e.ground[n],0)/4,r.water[a]=+(s(e.water)>=2),r.road[a]=+(s(e.road)>=1),r.green[a]=+(s(e.green)>=2),!r.water[a]&&!r.road[a]&&s(e.building)>=2&&(r.building[a]=e.building[o.find(t=>e.building[t])])}return r}(m);return}p===void 0&&(p=t.cpu?null:f.create());let r=performance.now(),i=t.coarse?h:m,a=t.coarse?t.plans.map(e=>e.map(n)):t.plans,o=t.coarse?{...t.opt,seconds:3e3}:t.opt,s=t.cpu||!p?`CPU`:`GPU`,l=s===`GPU`?p.simulate(i,t.storm,a,o):a.map(e=>c(i,t.storm,e,o));self.postMessage({id:t.id,results:l,engine:s,ms:performance.now()-r},{transfer:l.flatMap(e=>e.frames.map(e=>e.buffer))})};