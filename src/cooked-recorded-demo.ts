/** De-identified, read-only projection of the sealed Build 08C evidence. */
export const cookedRecordedDemo={
  label:'Recorded Cooked evidence · Build 08C',
  sourceRevision:'9016008fe72f8beda0ceb06d33056025e92b8fb4',
  recorded:true,
  examples:[
    {id:'native-503',title:'Native 503 and recovery',finding:'No alert',
      summary:'The authentic pickup page showed its real HTTP 503 alert. The same booking recovered after the isolated writer lock was released.',
      steps:[
        {label:'Native response',detail:'HTTP 503 · Pickup service unavailable. Please try again.'},
        {label:'Independent pre-retry read',detail:'0 tickets, 0 active holds, booking receipt absent.'},
        {label:'Byte-identical retry',detail:'HTTP 200. Independent SQLite read shows 1 ticket, 1 derived hold, and a booking receipt.'}
      ]},
    {id:'duplicate',title:'Duplicate after a withheld success',finding:'Regression',
      summary:'Both versions returned an upstream success. The controlled harness withheld the first delivery to the caller. The seeded candidate persisted an extra ticket.',
      steps:[
        {label:'Scoped retry',detail:'Verify owner, request and payload in the stored collection.'},
        {label:'Terminal readback',detail:'Reference: 1 ticket. Seeded candidate: 2 tickets. Held credits derive from these same tickets.'},
        {label:'Recorded investigation',detail:'Retry correlation cost 1 and terminal-record inspection cost 4. Regression at total cost 5.'}
      ]},
    {id:'unresolved',title:'The same comparison without readback',finding:'Unresolved comparison',
      summary:'Successful HTTP responses alone do not establish persistence.',
      steps:[{label:'Recorded investigation',detail:'Retry correlation completed at cost 1. With terminal readback unavailable, the investigation stopped unresolved.'}]}
  ]
} as const;
