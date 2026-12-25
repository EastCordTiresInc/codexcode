const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [
  'styles.css',
  'used-tires-card.css',
  'video-section.css',
  'warranty-section.css',
  'popular-brands.css',
  'shopping-guides.css',
  'tire-size-calculator.css',
  'inspection-section.css',
  'heading-balance.css',
  'footer-section.css',
  'auth.css',
  'contact-section.css',
  'chat.css',
];

const css = files.map((file) => {
  const body = fs.readFileSync(path.join(root, file), 'utf8').trim();
  return `/* ${file} */\n${body}`;
}).join('\n\n');

fs.writeFileSync(path.join(root, 'home.css'), `${css}\n`);
console.log(`Wrote home.css from ${files.length} stylesheets`);
