export function transformPoint(m,p){return [m[0]*p[0]+m[1]*p[1]+m[4],m[2]*p[0]+m[3]*p[1]+m[5]];}

export function multiply(a,b){
  return [a[0]*b[0]+a[1]*b[2],a[0]*b[1]+a[1]*b[3],
    a[2]*b[0]+a[3]*b[2],a[2]*b[1]+a[3]*b[3],
    a[0]*b[4]+a[1]*b[5]+a[4],a[2]*b[4]+a[3]*b[5]+a[5]];
}

function rotation(p,degrees,shift=[0,0]){
  const angle=degrees*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  return [c,-s,s,c,p[0]-c*p[0]+s*p[1]+shift[0],p[1]-s*p[0]-c*p[1]+shift[1]];
}

export function armMatrices(shoulder,elbow,upper,bend){
  const magnitude=value=>Math.sqrt(value*value+1)-1;
  const wanted=magnitude(upper)*.25+magnitude(bend)*.05;
  const lift=wanted<=10?wanted:wanted>=14?12:10+(wanted-10)-(wanted-10)**2/8;
  const arm=rotation(shoulder,upper,[0,-lift]);
  const e=transformPoint(arm,elbow);
  return {
    upper:arm,
    forearm:multiply(arm,rotation(elbow,bend)),
    pad:rotation(shoulder,6*Math.tanh(upper*.18/6),[0,-lift]),
    elbow:[1,0,0,1,e[0]-elbow[0],e[1]-elbow[1]],
    socket:[1,0,0,1,0,-lift],
    rest:[1,0,0,1,0,0],
  };
}

// The sleeve mesh and joint axis stay fixed in reference space throughout the motion.
export function prepareSleeve(points,shoulder,elbow,radius){
  const dx=elbow[0]-shoulder[0],dy=elbow[1]-shoulder[1];
  const length=Math.hypot(dx,dy),ux=dx/length,uy=dy/length;
  const bent=points.map(p=>p.slice());
  const vertices=[];
  for(let i=0;i<points.length;i++){
    const x=points[i][0]-elbow[0],y=points[i][1]-elbow[1];
    const along=x*ux+y*uy;
    if(along<=-radius)continue;
    vertices.push({out:bent[i],across:-x*uy+y*ux,arc:Math.min(along+radius,2*radius),tail:Math.max(0,along-radius)});
  }
  return bend=>{
    if(bend===0)return points;
    const angle=bend*Math.PI/180,r=2*radius/angle;
    for(const {out,across,arc,tail} of vertices){
      const theta=angle*arc/(2*radius);
      const c=Math.cos(theta),s=Math.sin(theta);
      const a=-radius+r*s+tail*c-across*s;
      const b=r*(1-c)+tail*s+across*c;
      out[0]=elbow[0]+a*ux-b*uy;
      out[1]=elbow[1]+a*uy+b*ux;
    }
    return bent;
  };
}

export function bendSleevePoint(point,shoulder,elbow,bend,radius){
  return prepareSleeve([point],shoulder,elbow,radius)(bend)[0];
}

export function advanceSpring(state,target,seconds,omega,maxSpeed){
  if(seconds===0)return {...state};
  const steps=Math.ceil(seconds*240),h=seconds/steps;
  let value=state.value,velocity=state.velocity;
  for(let i=0;i<steps;i++){
    const acceleration=omega*omega*(target-value)-2*omega*velocity;
    const next=Math.max(-maxSpeed,Math.min(maxSpeed,velocity+acceleration*h));
    value+=(velocity+next)*h/2;velocity=next;
  }
  return {value,velocity};
}

export function bendEarPoint(point,pivot,degrees,flex,height,stretch=1){
  const t=Math.max(0,Math.min(1,(pivot[1]-point[1])/height));
  const x=(point[0]-pivot[0])*(1+(1/Math.sqrt(stretch)-1)*t);
  const y=(point[1]-pivot[1])*(1+(stretch-1)*t);
  // Quadratic flex leaves the buried root and its tangent continuous.
  const angle=(degrees+flex*t*t)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  return [pivot[0]+c*x-s*y,pivot[1]+s*x+c*y];
}

export function earTarget(time,side,activity='Idle',elapsed=time,mouth=0){
  const sign=side==='left'?-1:1,phase=side==='left'?0:1.8;
  const pulse=(at,width)=>Math.abs(at)<width?Math.cos(at/width*Math.PI/2)**2:0;
  let angle=Math.sin(time*1.25+phase)*.7;
  let flex=Math.sin(time*1.7+phase)*.8;
  let stretch=1;
  if(activity==='Idle'){
    const cycle=side==='left'?7.6:9.3;
    const at=(time+phase)%cycle-4.1;
    const flick=pulse(at,.22)-.35*pulse(at-.3,.24);
    angle+=sign*14*flick;flex-=sign*8*flick;
  }else if(activity==='Listening'){
    angle-=sign*6;
    angle+=sign*2.8*pulse((time+phase)%4.6-2.5,.18);
    stretch=1.025;
  }else if(activity==='Greeting'){
    const bounce=pulse(elapsed-.48,.36)+.85*pulse(elapsed-1.2,.36);
    angle+=sign*(-3+13*bounce);
    flex-=sign*6*bounce;
    stretch=1+.035*bounce;
  }else if(activity==='Thinking'){
    angle+=side==='left'?-10:-4;
    flex+=side==='left'?-5:2;
  }else if(activity==='Speaking'){
    angle+=sign*(1.8*mouth+1.2*Math.sin(time*4+phase)*mouth);
    flex+=sign*1.8*mouth;
    stretch=1+.015*mouth;
  }
  return {angle,flex,stretch};
}
