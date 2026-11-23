// Bound bytes before allocating an entire remote response. No provider payload
// is included in errors, logs or telemetry. Caller owns JSON schema validation.
export async function boundedResponseText(response,maxBytes=100000){
 const length=response.headers?.get?.('content-length');
 if(length!==null&&length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maxBytes)){await response.body?.cancel?.();throw Error('Provider response exceeds supported limits');}
 if(!response.body?.getReader)throw Error('Provider streaming response unavailable');
 const reader=response.body.getReader();const chunks=[];let size=0;
 try{for(;;){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error('Provider response exceeds supported limits');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('Provider returned unsupported text');}
}
