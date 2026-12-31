// Local operator tool. Never supply upload credentials to Render or ship them in the iOS app.
import {readFile,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {validClip,validRelease,storage,bucket} from './story-media.mjs'
async function upload(){
 const [manifest,folder,action]=process.argv.slice(2)
 if(!manifest||!folder||!['--check','--upload'].includes(action))throw Error('usage')
 const {release,files}=JSON.parse(await readFile(manifest))
 if(!validRelease(release)||!Array.isArray(files)||!files.length||files.length>39||!files.every(validClip)||new Set(files).size!==files.length)throw Error('manifest')
 const client=action==='--upload'?storage(process.env,'WRITE'):null
 if(action==='--upload'&&!client)throw Error('credentials')
 for(const file of files){
  const s=await stat(join(folder,file))
  if(!s.isFile()||!s.size)throw Error('invalidFile')
 }
 for(const file of files){
  const key='drama/'+release+'/'+file,source=join(folder,file)
  console.log(action,'oss://'+bucket+'/'+key)
  if(!client)continue
  const headers={'Content-Type':'video/mp4','x-oss-forbid-overwrite':'true'}
  if((await stat(source)).size<8*1024*1024)await client.put(key,source,{headers})
  else await client.multipartUpload(key,source,{parallel:3,partSize:8*1024*1024,headers,mime:'video/mp4'})
 }
}
upload().catch(e=>{console.error('Stopped. Check manifest, files and uploader permissions.',e.status||e.code||'');process.exitCode=1})
