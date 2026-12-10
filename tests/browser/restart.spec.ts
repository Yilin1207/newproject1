import {test,expect} from "@playwright/test";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {randomUUID} from "node:crypto";

test("the session and finished result survive a production server restart",async({playwright},info)=>{
  test.skip(info.project.name!=="desktop");
  test.setTimeout(60000);
  async function server(){
    const child=spawn(process.execPath,["--import","tsx","server.ts","--hostname","127.0.0.1","--port","0"],{
      env:process.env,stdio:["ignore","ignore","inherit","ipc"],windowsHide:true
    });
    const [{port}]=await once(child,"message");
    return {url:"http://127.0.0.1:"+port,stop:async()=>{const ended=once(child,"exit");child.disconnect();await ended;}};
  }
  const http=await playwright.request.newContext();
  let processUnderTest=await server();
  try {
    const post=(path:string,data:object)=>http.post(processUnderTest.url+path,{data});
    const name="Restart"+Date.now();
    expect((await post("/api/auth/register",{username:name,email:name+"@example.test",password:randomUUID()})).ok()).toBeTruthy();
    const setup=await post("/api/coop",{action:"create",name,character:"ren"});
    const {view}=await setup.json();
    const guest=await playwright.request.newContext();
    try {expect((await guest.post(processUnderTest.url+"/api/coop",{data:{action:"join",code:view.code,name:"Friend",character:"tim"}})).ok()).toBeTruthy();}
    finally {await guest.dispose();}
    expect((await post("/api/coop",{action:"storm",code:view.code})).ok()).toBeTruthy();
    await expect.poll(async()=>(await (await post("/api/coop",{action:"sync",code:view.code})).json()).view.game.phase,
      {timeout:30000,intervals:[1000]}).toBe("finished");
    await processUnderTest.stop();
    processUnderTest=await server();
    expect((await (await http.get(processUnderTest.url+"/api/auth/me")).json()).username).toBe(name);
    expect((await (await http.get(processUnderTest.url+"/api/games/history")).json())[0].match_id).toBe(view.matchId);
  } finally {await processUnderTest.stop();await http.dispose();}
});
