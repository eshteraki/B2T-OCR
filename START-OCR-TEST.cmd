@echo off
cd /d "%~dp0"
echo.
echo Starting the local OCR test server...
echo When the server is ready, open this address in your browser:
echo http://localhost:8000/paddleocr-test.html
echo.
node -e "const h=require('http'),f=require('fs'),p=require('path');const root=process.cwd();h.createServer((q,s)=>{const u=decodeURIComponent(new URL(q.url,'http://localhost').pathname);const n=p.resolve(root,'.'+u);if(n!==root&&!n.startsWith(root+p.sep)){s.statusCode=403;return s.end('Forbidden')}f.createReadStream(n).on('error',()=>{s.statusCode=404;s.end('Not found: '+u)}).pipe(s)}).listen(8000,'127.0.0.1',()=>console.log('Server ready: http://localhost:8000/paddleocr-test.html'));"
pause
