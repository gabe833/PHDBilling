// state: {pm:{properties, rows, meta, deposits}, owners:[], md, mdLinks}; changes it in place and returns the number of changes
export function runApply(state, today){
  S = state; TODAY = today; _mdxCache = null; _mdLines = null;
  if(!mdReady() || mdLinks().auto === false) return 0;
  return mdApply({auto:true, quiet:true});
}

