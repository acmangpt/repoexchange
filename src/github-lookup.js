export async function lookupRepository(name, fetcher=fetch){
 let response;
 try{response=await fetcher('https://api.github.com/repos/'+name,{headers:{'User-Agent':'Repo-Exchange','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},signal:AbortSignal.timeout(7000)})}catch{return null}
 if(response.status===404)throw new Error('Repository not found or not public.');
 if(!response.ok)return null;
 let repository;try{repository=await response.json()}catch{return null}
 if(repository.private||repository.archived)throw new Error('Only public, non-archived repositories can be submitted.');
 if(!Number.isSafeInteger(repository.id)||typeof repository.full_name!=='string'||!Number.isFinite(repository.stargazers_count))return null;
 return repository;
}
