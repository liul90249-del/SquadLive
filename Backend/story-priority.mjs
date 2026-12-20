import {randomUUID} from 'node:crypto'

// Ephemeral, opaque proof of eligibility. No link to the wallet or chat history.
export function priorityPool(clock=Date.now){
 const tickets=new Map()
 return {
  issue(){
   const now=clock()
   for(const [key,until] of tickets){
    if(until>now)break
    tickets.delete(key)
   }
   if(tickets.size>=4096)tickets.delete(tickets.keys().next().value)
   const key=randomUUID()
   tickets.set(key,now+15*60*1000)
   return key
  },
  accepts(key){return typeof key==='string' && (tickets.get(key)??0)>clock()}
 }
}
