/** ZIP store format. Original XML/PDF bytes remain unchanged; no remote service. */
export function zipFiles(files:{name:string;bytes:Uint8Array}[]){
 const table=Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
 const crc=(b:Uint8Array)=>{let n=0xffffffff;for(const x of b)n=table[(n^x)&255]^(n>>>8);return(n^0xffffffff)>>>0;};
 const out:Buffer[]=[],directory:Buffer[]=[];let offset=0;
 for(const file of files){
  const safe=file.name.replace(/\\/g,'/');if(safe.startsWith('/')||/^[A-Za-z]:/.test(safe)||safe.split('/').includes('..')||safe.includes('\0'))throw new Error('Caminho inválido no ZIP.');
  const name=Buffer.from(safe,'utf8'),data=Buffer.from(file.bytes),sum=crc(data);
  const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt32LE(sum,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
  header.writeUInt16LE(33,12);out.push(header,name,data);const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(33,14);central.writeUInt32LE(sum,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);directory.push(central,name);offset+=header.length+name.length+data.length;
 }
 const cd=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...out,cd,end]);
}
