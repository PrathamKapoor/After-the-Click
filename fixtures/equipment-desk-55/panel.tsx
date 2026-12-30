// Optional illustrative client source, not served by the offline HTTP fixture.
export function Form(){
 async function request(e:SubmitEvent){e.preventDefault();
  const run=()=>fetch('/kits/borrow',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kit:'tripod',correlation_id:'demo'})});
  try{await run();}catch{await run();}
 }
 return <form onSubmit={request}><button>Reserve tripod</button></form>;
}
