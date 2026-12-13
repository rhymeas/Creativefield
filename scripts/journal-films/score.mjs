// A quiet original four-bar score with a soft attack on each edit.
export function score(index){
  const rate=44100, out=Buffer.alloc(20*rate*2), wave=new Float32Array(rate*20);
  const tones=[0,2,4,7,9,12,14,16];
  function strike(t,n,gain,decay,pan=0){
    const f=440*2**((n-69)/12);
    for(let i=0;i<rate*decay*4&&i+Math.floor(t*rate)<wave.length;i++){
      const s=i/rate,phi=2*Math.PI*f*s;
      const a=Math.min(1,s/.015)*Math.exp(-s/decay);
      wave[i+Math.floor(t*rate)]+=gain*a*(Math.sin(phi)+.27*Math.sin(2.002*phi)+.09*Math.sin(3*phi+pan));
    }
  }
  for(let j=0;j<4;j++){
    const root=47+[0,5,2,0][j]+[0,2,5,7][index%4];
    strike(j*5,root-12,.105,1.4);
    strike(j*5+.04,root+7,.066,1.25);
    for(const [k,d] of [0,.625,1.875,2.5,3.75].entries()){
      if(j===3&&k>2)break;
      strike(j*5+d,root+12+tones[(index*3+k*(index%3+1)+j)%6],k===0?.11:.065,.54,k);
    }
  }
  for(let i=0;i<wave.length;i++)out.writeInt16LE(Math.round(30000*wave[i]*Math.min(1,(wave.length-i)/33000)),i*2);
  return out;
}
