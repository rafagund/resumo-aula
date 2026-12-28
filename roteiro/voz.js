// Voz: recebe o nivel do microfone (dB, a cada 20 ms) e diz se ha fala e quantas silabas passaram.
// Funcoes puras, sem tela, para poder testar com gravacoes reais.
(function(g){
  function silabas(p){
    p=p.toLowerCase().normalize('NFD').replace(/[\u0300\u0301\u0302\u0308\u0327]/g,function(c){return c==='\u0301'||c==='\u0302'?'\u0301':''}).replace(/qu(?=[ei\u0301])|gu(?=[ei])/g,'k');
    if(/^\d+$/.test(p))return Math.min(8,p.length*2);
    var m=p.match(/[aeiouy\u0303\u0301]+/g),n=0;if(!m)return 1;
    m.forEach(function(v){var t=v.replace(/[\u0301\u0303]/g,'');n+=t.length<3?(/^(ia|io|ea|eo|ua|uo|ie|aa|ee|oo)$/.test(t)&&/\u0301/.test(v)?2:1):2});return n
  }
  function Voz(o){o=o||{};this.sens=o.sens||0;this.chao=null;this.hist=[];this.fala=false;this.tFala=-9;this.t=0;this.env=null;this.vale=99;this.pico=-99;this.sobe=false;this.on=[];this.nivel=0}
  Voz.prototype.passo=function(db,dt){
    if(!isFinite(db)||db<-100)db=-100;this.t+=dt;
    // ruido da sala: percentil baixo dos ultimos ~12 s
    this.hist.push(db);if(this.hist.length>600)this.hist.shift();
    if(this.chao===null||this.hist.length%10===0||this.hist.length>=600&&((this.n=(this.n|0)+1)%10===0)){var s=this.hist.slice().sort(function(a,b){return a-b});this.chao=s[Math.floor(s.length*.08)];this.topo=s[Math.floor(s.length*.95)]}
    // nos primeiros segundos ainda nao ha silencio para comparar
    if(this.t<4)this.chao=Math.min(this.chao,-52);this.topo=Math.max(this.topo,this.chao+8);
    var faixa=Math.max(0,this.topo-this.chao),lim=this.chao+Math.max(7,Math.min(16,faixa*.38))-this.sens*3;
    this.lim=lim;this.nivel=Math.max(0,Math.min(1,(db-this.chao)/Math.max(18,faixa)));
    if(db>lim){this.cont=(this.cont||0)+dt;if(this.cont>=.05)this.tFala=this.t}else this.cont=0;
    // continua falando por um instante depois do som: consoantes e respiros curtos
    this.fala=this.t-this.tFala<.22;
    // silabas: subidas do volume
    this.env=this.env===null?db:this.env+(db-this.env)*(1-Math.exp(-dt/.042));var e=this.env,nova=false;
    if(!this.sobe){if(e<this.vale)this.vale=e;if(e-this.vale>2.2&&e>lim){this.sobe=true;this.pico=e;nova=true}}
    else{if(e>this.pico)this.pico=e;if(this.pico-e>1.8){this.sobe=false;this.vale=e}}
    if(nova)this.on.push(this.t);while(this.on.length&&this.on[0]<this.t-4)this.on.shift();
    return this.fala
  };
  // Leitor: transforma fala em posicao no roteiro (em silabas).
  function Leitor(total,o){o=o||{};this.total=total;this.p=0;this.vel=o.vel||1;this.voz=new Voz(o);this.andou=0}
  Leitor.BASE=6.3;Leitor.ONS=3.7;
  Leitor.prototype.passo=function(db,dt){
    var v=this.voz,f=v.passo(db,dt);
    if(f){var k=this.andou<25?1:Math.max(.7,Math.min(1.3,.5+.5*v.on.length/4/Leitor.ONS)),d=Leitor.BASE*this.vel*k*dt;
      this.p=Math.min(this.total,this.p+d);this.andou+=d}
    return f
  };
  Leitor.prototype.vai=function(p){p=Math.max(0,Math.min(this.total,p));var d=p-this.p;
    // aprende o ritmo quando a pessoa corrige com o dedo no meio da leitura
    if(this.andou>60&&Math.abs(d)>4&&Math.abs(d)<this.andou*.5)this.vel=Math.max(.6,Math.min(1.7,this.vel*Math.max(.88,Math.min(1.12,(this.andou+d)/this.andou))));
    this.p=p;this.andou=0};
  // Palavras: acha no roteiro o trecho que acabou de ser falado. lista = palavras normalizadas do roteiro.
  function norm(p){return p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'')}
  function parece(a,b){if(a===b)return 1;if(!a||!b)return 0;var n=Math.min(a.length,b.length),m=Math.max(a.length,b.length),i=0;if(n<3)return 0;while(i<n&&a[i]===b[i])i++;return i>=3&&i/m>=.6?.7:0}
  function achar(lista,atual,ouvidas){
    var h=ouvidas.slice(-7),n=h.length,melhor=null,nota=0;if(!n)return null;
    for(var e=Math.max(0,atual-8);e<Math.min(lista.length,atual+32);e++){
      var i=e,j=n-1,s=0,falhas=0,lig=0;
      while(j>=0&&i>=0&&falhas<4){var q=parece(h[j],lista[i]);if(q){s+=q*(h[j].length>3?1.25:.7);lig++;i--;j--}
        else if(j>0&&parece(h[j-1],lista[i])){j--;falhas++;s-=.3}else if(i>0&&parece(h[j],lista[i-1])){i--;falhas++;s-=.3}else{i--;j--;falhas++;s-=.35}}
      s-=Math.abs(e-atual)*(e<atual?.09:.035);
      if(!parece(h[n-1],lista[e])&&!(n>1&&parece(h[n-2],lista[e])))continue;
      if(lig>=Math.min(3,n)&&s>nota){nota=s;melhor=e}
    }
    return nota>=(n<3?1.2:1.7)?melhor:null
  }
  // Roteiro: separa a fala das marcacoes. Nos roteiros com secoes [Nome - tempo], so o que esta entre aspas e fala.
  function ler(txt){
    var L=txt.replace(/\r/g,'').replace(/\u2028/g,'\n').split('\n').map(function(l){return l.replace(/\*\*/g,'').replace(/^\s*#+\s*/,'').trim()}).filter(Boolean),R=[],
      sec=/^\W*\[.*\]\W*$/u,asp=/[\u201c"]([^\u201d"]+)[\u201d"]/g,
      formato=L.some(function(l){return sec.test(l)})&&L.filter(function(l){return /^[^\p{L}\d(]*[\u201c"]/u.test(l)}).length>=2,fim=false,comecou=!formato;
    L.forEach(function(l){
      if(sec.test(l)){comecou=true;R.push({t:'s',x:l.replace(/^\W*\[\W*|\]\W*$/gu,'').replace(/\s*[\u2013\u2014-]\s*\d+:\d.*$/,'').trim()});return}
      if(formato&&/^\W*(sugest\u00f5es extras|antes de gravar)/iu.test(l))fim=true;
      if(fim||!comecou)return;
      if(/^\(.*\)[.]?$/.test(l)){R.push({t:'c',x:l.replace(/^\(|\)[.]?$/g,'')});return}
      if(formato){if(/^objetivo\s*:/i.test(l))return;var f=[],m;asp.lastIndex=0;if(/^[^\p{L}\d]*[\u201c"]/u.test(l)){while(m=asp.exec(l))f.push(m[1].trim());if(!f.length)f.push(l.replace(/^[^\p{L}\d]+/u,''))}
        if(f.length)R.push({t:'f',x:f.join(' ')});else R.push({t:'c',x:l});return}
      R.push({t:'f',x:l})});
    return R
  }
  g.EFVoz={Voz:Voz,Leitor:Leitor,silabas:silabas,norm:norm,achar:achar,ler:ler}
})(typeof window!=='undefined'?window:globalThis);
