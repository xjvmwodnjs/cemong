/* CEmong — original vector-style canvas mascot. No network, dependencies or fonts required. */
(function(root){
"use strict";
const states={
 idle:{label:"대기",duration:3600,message:"헤헤, 뭐 도와줄까?"},
 greet:{label:"인사",duration:2400,message:"왔어?! 오늘도 같이 해보자!"},
 listen:{label:"듣는 중",duration:2400,message:"응응, 듣고 있어!"},
 think:{label:"생각 중",duration:3200,message:"으음... 잠깐만 생각해 볼게!"},
 work:{label:"작업 중",duration:2400,message:"나 열심히 하는 중이야!"},
 guide:{label:"화면 안내",duration:2400,message:"여기야! 이쪽을 봐봐."},
 success:{label:"완료",duration:2200,message:"짜잔! 다 해냈다!"},
 error:{label:"막힘",duration:3000,message:"앗, 여기서 막혔어. 다시 해볼까?"},
 sleep:{label:"휴식",duration:4200,message:"쿨쿨... 잠깐 쉬는 중"}
};
const TAU=Math.PI*2; const sin=Math.sin,cos=Math.cos;
function draw(canvas,state="idle",elapsed=0,{shadow=true}={}){
 const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height, d=states[state]||states.idle;
 const p=((elapsed%d.duration)+d.duration)%d.duration/d.duration,t=p*TAU;
 ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w/2,h/2);const s=Math.min(w,h)/256;ctx.scale(s,s);ctx.translate(-128,-128);
 function path(fn,fill,stroke,lw=2){ctx.beginPath();fn(ctx);if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lw;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke()}}
 function ellipse(x,y,rx,ry,fill,stroke=null,lw=2){path(c=>c.ellipse(x,y,rx,ry,0,0,TAU),fill,stroke,lw)}
 function grad(x,y,x2,y2,stops){const g=ctx.createLinearGradient(x,y,x2,y2);stops.forEach(([p,c])=>g.addColorStop(p,c));return g}
 function line(fn,color,width=2.5){path(fn,null,color,width)}
 function star(x,y,r,col){path(c=>{c.moveTo(x,y-r);c.quadraticCurveTo(x+2,y-2,x+r,y);c.quadraticCurveTo(x+2,y+2,x,y+r);c.quadraticCurveTo(x-2,y+2,x-r,y);c.quadraticCurveTo(x-2,y-2,x,y-r)},col)}
 let bounce=2*sin(t),squash=1+.018*cos(t),rot=.012*sin(t),blink=(p>.77&&p<.83);
 if(state==="greet"){bounce=-5*Math.abs(sin(t));rot=.025*sin(t)}
 if(state==="success"){bounce=-19*Math.pow(Math.max(0,sin(t)),2);squash=1+.045*sin(t);rot=.035*sin(t)}
 if(state==="think"){rot=-.10+.025*sin(t);blink=false}
 if(state==="error"){rot=.025*sin(2*t);bounce=1.4*sin(t)}
 if(state==="sleep"){rot=-.08;bounce=1.2*sin(t);squash=1+.035*sin(t);blink=true}
 if(state==="guide"){rot=.035*sin(t);bounce=-2}
 if(state==="work"){bounce=2*sin(2*t);rot=.018*sin(2*t)}
 if(shadow) ellipse(128,219,50-(-bounce*.35),7,"rgba(46,86,75,0.13)");
 ctx.save();ctx.translate(128,162+bounce);ctx.rotate(rot);ctx.scale(1/squash,squash);ctx.translate(-128,-162);
 // feet, smooth satin finish
 for(const x of [98,158])ellipse(x,208,19,11,grad(x,198,x,219,[[0,"#9cdcc6"],[1,"#65b69d"]]),"#498e7b",1.7);
 // sprout ears. Distinct asymmetrical silhouette.
 path(c=>{c.moveTo(113,82);c.bezierCurveTo(83,72,74,36,91,27);c.bezierCurveTo(108,16,129,46,128,78);c.closePath()},grad(83,30,128,78,[[0,"#d5f5e4"],[1,"#78c8aa"]]),"#4b9b80",2);
 path(c=>{c.moveTo(133,80);c.bezierCurveTo(132,44,157,21,174,33);c.bezierCurveTo(189,44,168,77,146,85);c.closePath()},grad(151,30,140,90,[[0,"#c3f1d9"],[1,"#68bda1"]]),"#4b9b80",2);
 line(c=>{c.moveTo(95,39);c.quadraticCurveTo(111,48,116,68)},"#e4faeb",3);
 line(c=>{c.moveTo(168,43);c.quadraticCurveTo(151,52,145,70)},"#e4faeb",3);
 // arms independently articulated
 function arm(x,y,angle,scale=1){ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(scale,scale);ellipse(0,10,12,19,grad(-10,0,9,25,[[0,"#b9ead3"],[1,"#75c4a9"]]),"#4b9b80",1.8);ellipse(-4,5,3,6,"rgba(255,255,255,.38)");ctx.restore()}
 let la=.42,ra=-.42;
 if(state==="greet")ra=-2.6+.34*sin(3*t);
 if(state==="listen")ra=-1.8+.10*sin(t);
 if(state==="think")ra=-2.2;
 if(state==="success"){la=2.5+.16*sin(t);ra=-2.5-.16*sin(t)}
 if(state==="guide")ra=-1.6+.08*sin(t);
 if(state==="work"){la=-.2+.1*sin(2*t);ra=.2-.1*sin(2*t)}
 arm(66,154,la);arm(190,154,ra);
 // rounded pear-shaped body
 path(c=>{c.moveTo(128,69);c.bezierCurveTo(172,68,200,101,200,151);c.bezierCurveTo(200,193,174,211,128,211);c.bezierCurveTo(82,211,56,193,56,151);c.bezierCurveTo(56,101,84,68,128,69);c.closePath()},grad(94,70,165,211,[[0,"#d6f7e3"],[.25,"#b2ebd2"],[.72,"#8bd6bd"],[1,"#70bdab"]]),"#438a79",2.4);
 path(c=>{c.moveTo(74,109);c.bezierCurveTo(82,89,100,79,120,78);c.bezierCurveTo(94,84,84,101,80,116);c.bezierCurveTo(77,121,71,117,74,109)},"rgba(255,255,255,.55)");
 // cream bib and subtle blush
 ellipse(128,179,35,25,grad(116,155,143,203,[[0,"#fff8df"],[1,"#f4e8c7"]]));
 ellipse(87,145,13,8,"#f4aab0");ellipse(169,145,13,8,"#f4aab0");
 ellipse(83,142,4,2,"rgba(255,255,255,.50)");ellipse(165,142,4,2,"rgba(255,255,255,.50)");
 // faces
 const ink="#223b3a";
 function eye(x,y){ellipse(x,y,9.8,13.4,ink);ellipse(x-3,y-5,3.3,4.4,"#fffdf0");ellipse(x+3,y+3,1.7,2.3,"#8fb6a9")}
 if(blink||state==="success"){for(const x of [103,153])line(c=>{c.moveTo(x-8,132);c.quadraticCurveTo(x,state==="sleep"?139:119,x+8,132)},ink,3.5)}
 else {eye(103,state==="think"?126:128);eye(153,state==="think"?125:128)}
 if(state==="success"||state==="greet"){path(c=>{c.moveTo(116,145);c.quadraticCurveTo(128,150,140,145);c.quadraticCurveTo(128,172,116,145)},ink);ellipse(128,157,5.3,3.3,"#f69fa4")}
 else if(state==="error"){line(c=>{c.moveTo(120,151);c.quadraticCurveTo(128,142,136,151)},ink,2.9);path(c=>{c.moveTo(164,140);c.quadraticCurveTo(174,152,170,157);c.quadraticCurveTo(161,162,162,153);c.closePath()},"#6cbbea","#3987b4",1)}
 else if(state==="sleep"||state==="listen")ellipse(128,147,4.7,4.2,ink)
 else if(state==="think"){ellipse(130,149,4,3,ink);line(c=>{c.moveTo(92,108);c.quadraticCurveTo(103,103,113,109)},ink,2)}
 else line(c=>{c.moveTo(119,145);c.quadraticCurveTo(128,155,137,145)},ink,3.1);
 // genuine CE staff badge on tummy
 path(c=>{c.roundRect(112,173,32,19,7)}, "#fcce82","#ca914f",1.4);
 ctx.fillStyle="#745339";ctx.font="bold 12px Arial, sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("CE",128,183);
 // working prop: tablet
 if(state==="work"){ctx.save();ctx.translate(128,190);ctx.rotate(-.05+.03*sin(t));path(c=>c.roundRect(-28,-15,56,27,6),"#f8fcff","#547e82",2);path(c=>c.roundRect(-23,-10,46,17,3),"#b6dce0");for(let i=0;i<3;i++)line(c=>{c.moveTo(-17,-6+i*5);c.lineTo(-3+i*7,-6+i*5)},"#fff",1.8);ctx.restore()}
 if(state==="sleep"){path(c=>{c.moveTo(75,182);c.quadraticCurveTo(130,164,182,183);c.lineTo(177,201);c.quadraticCurveTo(126,217,80,201);c.closePath()},"#f6dbb3","#d3ae81",1.7);ellipse(105,187,4,2,"#fff3d7");ellipse(151,194,4,2,"#fff3d7")}
 ctx.restore();
 // status accents outside body
 if(state==="greet"||state==="success"){star(211,82+4*sin(t),9,"#e9b34f");star(44,102-4*sin(t),6,"#f2c779");if(state==="success")star(194,55,4.5,"#e9a854")}
 if(state==="listen"){for(let i=0;i<3;i++){const a=0.3+.5*(.5+.5*sin(t+i));ctx.globalAlpha=a;line(c=>c.arc(195,95,12+i*6,-.65,.65),"#539dbe",2)}ctx.globalAlpha=1}
 if(state==="think"){for(let i=0;i<3;i++)ellipse(190+i*10,69-4*i,2.8+1.5*(.5+.5*sin(t-i)),2.8+1.5*(.5+.5*sin(t-i)),"#619f8f")}
 if(state==="sleep"){ctx.font="bold 18px Arial";ctx.fillStyle="#6796b2";ctx.fillText("z",196,80-6*sin(t));ctx.font="bold 12px Arial";ctx.fillText("z",214,58-6*sin(t))}
 if(state==="guide"){const x=222+3*sin(t);path(c=>{c.moveTo(x-18,143);c.lineTo(x+5,143);c.lineTo(x-2,136);c.lineTo(x+10,143);c.lineTo(x-2,150);c.lineTo(x+5,143)} ,null,"#e4aa4c",3);star(235,116,5,"#edb95c")}
 if(state==="error"){ctx.font="bold 20px Arial";ctx.fillStyle="#e09771";ctx.fillText("!",206,87)}
 ctx.restore();
}
class Mascot {
 constructor(canvas,{state="idle",shadow=true,onChange=()=>{}}={}){this.canvas=canvas;this.state=states[state]?state:"idle";this.shadow=shadow;this.onChange=onChange;this.start=performance.now();this.paused=false;this.tick=this.tick.bind(this);this.raf=requestAnimationFrame(this.tick)}
 tick(time){if(!this.paused)draw(this.canvas,this.state,time-this.start,{shadow:this.shadow});this.raf=requestAnimationFrame(this.tick)}
 setState(state){if(!states[state])throw new Error("Unknown CEmong state: "+state);this.state=state;this.start=performance.now();this.onChange(state,states[state]);if(this.paused)draw(this.canvas,this.state,0,{shadow:this.shadow})}
 setPaused(value){this.paused=!!value;if(!value)this.start=performance.now()}
 destroy(){cancelAnimationFrame(this.raf)}
}
root.CEmong={states,draw,Mascot};
})(typeof window!=="undefined"?window:globalThis);
