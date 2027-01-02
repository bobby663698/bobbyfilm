// Retry only the initial project GET when a cold editor is still starting.
// A later change can supply its own snapshot while the first read is pending.
export async function readOnOpen<T>(read:(signal:AbortSignal)=>Promise<T>,live:()=>boolean) {
  try { return await read(AbortSignal.timeout(8000)); }
  catch (error) {
    const failure=error as {name?:string;status?:number}|undefined;
    if(!live() || (failure?.name!=='TimeoutError' && failure?.status!==503 && failure?.status!==504)) throw error;
    return read(AbortSignal.timeout(16000));
  }
}
