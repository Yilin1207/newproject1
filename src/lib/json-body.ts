import {ApiError} from "./accounts";

export async function readJson(request:Request,limit=16384):Promise<Record<string,unknown>> {
  const reader=request.body?.getReader();
  if(!reader) throw new ApiError(400,"Требуется JSON.");
  let size=0;
  const chunks:Uint8Array[]=[];
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.length;
      if(size>limit) {
        await reader.cancel();
        throw new ApiError(413,"Запрос слишком большой.");
      }
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  let parsed:unknown;
  try {parsed=JSON.parse(Buffer.concat(chunks).toString("utf8"));} catch {throw new ApiError(400,"Некорректный JSON.");}
  if(!parsed || typeof parsed!=="object" || Array.isArray(parsed)) throw new ApiError(400,"Некорректный запрос.");
  return parsed as Record<string,unknown>;
}
