const crypto = require('crypto');

function count67Split(text) {
  if (!text) return { isolated: 0, embedded: 0 };
  const isoMatches = text.match(/(?<!\d)67(?!\d)/g) || [];
  const allMatches = text.match(/67/g) || [];
  return {
    isolated: isoMatches.length,
    embedded: Math.max(0, allMatches.length - isoMatches.length),
  };
}

function hashText(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

async function analyzeMedia(url, filename = '') {
  const base = count67Split(`${filename} ${url}`);
  let isolated = base.isolated;
  let embedded = base.embedded;

  if (process.env.OCR_ENDPOINT && process.env.OCR_API_KEY && url) {
    try {
      const res = await fetch(process.env.OCR_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OCR_API_KEY}`,
        },
        body: JSON.stringify({ url }),
      });
      if (res.ok) {
        const data = await res.json();
        const ocr = count67Split(data.text || '');
        isolated += ocr.isolated;
        embedded += ocr.embedded;
      }
    } catch {
      // ignora errori di rete
    }
  }

  return { isolated, embedded };
}

module.exports = { count67Split, hashText, analyzeMedia };