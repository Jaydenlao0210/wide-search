// Cheerio's selector adapter expects domutils 3's isTag re-export, removed in v4.
export * from 'domutils-current';
export { isTag } from 'domhandler';
