// Each test runs in its own process. Keep live-period fixtures independent of
// the day on which CI happens to run, while retaining native Date semantics.
const NativeDate=Date;
const WORKDAY_NOW='2026-10-05T12:00:00Z';
function createClock(initial=WORKDAY_NOW) {
 let now=typeof initial==='number'?initial:NativeDate.parse(initial);
 if(!Number.isFinite(now))throw new TypeError('A test clock requires a valid instant');
 class ClockDate extends NativeDate {
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
 }
 return {
  Date:ClockDate,
  get now(){return now;},
  set now(value){if(!Number.isFinite(value))throw new TypeError('A test clock requires a valid instant');now=value;}
 };
}
module.exports={createClock,WORKDAY_NOW};
