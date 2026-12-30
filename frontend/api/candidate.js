import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import {databaseOptions, signingKey, route, previewAllowed} from './_candidate-core.mjs';

let pool;
let key;
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if (!previewAllowed(process.env,req.headers['x-campushub-preview-key'])) return res.status(404).json({message:'Not found'});
  try {
    key ??= signingKey(process.env.JWT_SECRET);
    pool ??= mysql.createPool(databaseOptions(process.env));
    const path = req.query.route;
    if (typeof path !== 'string') return res.status(400).json({message:'Route required'});
    if (req.method === 'POST' && (!req.headers['content-type']?.startsWith('application/json') ||
      Number(req.headers['content-length'] || 0) > 4096)) return res.status(400).json({message:'Invalid request'});
    const result = await route({method:req.method,path,body:req.body,authorization:req.headers.authorization}, {
      key,compare:bcrypt.compare,query:async(sql,values)=>(await pool.execute({sql,timeout:5000},values))[0]
    });
    return res.status(result.status).json(result.data);
  } catch {
    // Never log credentials, SQL parameter values, JWTs or personal data.
    return res.status(503).json({message:'Preview service unavailable'});
  }
}
