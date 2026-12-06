// Minimal zip writer (deflate) — avoids Windows backslash entry names.
const fs=require('fs'),path=require('path'),zlib=require('zlib');
const [,,src,dst]=process.argv;
const files=[];
(function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else files.push(p);}})(src);
const chunks=[];const central=[];let offset=0;
const crcTable=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
const crc32=b=>{let c=0xFFFFFFFF;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;};
for(const f of files){
  const rel=path.relative(src,f).split(path.sep).join('/');
  const data=fs.readFileSync(f);
  const comp=zlib.deflateRawSync(data,{level:9});
  const useStore=comp.length>=data.length; const payload=useStore?data:comp;
  const method=useStore?0:8;
  const crc=crc32(data);
  const lh=Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x0800,6);lh.writeUInt16LE(method,8);
  lh.writeUInt16LE(0,10);lh.writeUInt16LE(0,12); // time/date
  lh.writeUInt32LE(crc,14);lh.writeUInt32LE(payload.length,18);lh.writeUInt32LE(data.length,22);
  lh.writeUInt16LE(rel.length,26);lh.writeUInt16LE(0,28);
  const nameBuf=Buffer.from(rel,'utf8');
  chunks.push(lh,nameBuf,payload);
  const ch=Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x0800,8);
  ch.writeUInt16LE(method,10);ch.writeUInt16LE(0,12);ch.writeUInt16LE(0,14);
  ch.writeUInt32LE(crc,16);ch.writeUInt32LE(payload.length,20);ch.writeUInt32LE(data.length,24);
  ch.writeUInt16LE(rel.length,28);ch.writeUInt16LE(0,30);ch.writeUInt16LE(0,32);ch.writeUInt16LE(0,34);
  ch.writeUInt16LE(0,36);ch.writeUInt32LE(0,38);ch.writeUInt32LE(offset,42);
  central.push(ch,nameBuf);
  offset+=30+nameBuf.length+payload.length;
}
const cdSize=central.reduce((a,c)=>a+c.length,0);
const eocd=Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(files.length,8);eocd.writeUInt16LE(files.length,10);
eocd.writeUInt32LE(cdSize,12);eocd.writeUInt32LE(offset,16);eocd.writeUInt16LE(0,20);
fs.writeFileSync(dst,Buffer.concat([...chunks,...central,eocd]));
console.log('wrote',dst,files.length,'files');
