const fs=require('node:fs')
const {stringify}=require('csv-stringify/sync')
const [src,dest]=process.argv.slice(2)
const rows=JSON.parse(fs.readFileSync(src,'utf8'))
if(!Array.isArray(rows)||!rows.length||!rows.every(x=>x && typeof x==='object' && !Array.isArray(x)))throw Error('需要非空 JSON 对象数组')
const columns=[...new Set(rows.flatMap(Object.keys))]
fs.writeFileSync(dest,stringify(rows,{columns,header:true,bom:true,escape_formulas:true}),{flag:'wx'})
console.log(JSON.stringify({rows:rows.length,columns}))
