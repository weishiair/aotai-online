// Chinese names for the shared room actions in the map and field journal.
export const ACTIVITY_LABEL = {
  moving:'行进中', walking:'行进中', active:'行进中', idle:'停留', resting:'休整', sitting:'休整', rest:'休整', shopping:'采购中',
  camping:'扎营', camp:'扎营', inside:'帐内', sleeping:'睡眠', sleep:'睡眠', building:'搭建中', build:'搭建中', assisting:'协助搭帐',
  cooking:'煮饭', cook:'煮饭', warm:'取暖', melting:'融雪', melt:'融雪', drying:'烘干', dry:'烘干',
  treating:'处理伤势', treat:'处理伤势', repairing:'维修', repair:'维修', trapped:'雪坑受困', evacuating:'撤离中',
  carrying:'背负同伴', carried:'由同伴背负', busy:'忙碌中', rescuePull:'协力救援', down:'倒地', ended:'已结束', finished:'已结束',
};
export function describeRescue(x){
  if (x.kind==='roamRescue') return '救援队送回'+(x.wp||'安全航点');
  if (x.kind==='ropeIn') return x.byName+' 用协作绳把你拉出雪坑';
  if (x.kind==='ropeOut') return '用协作绳救出 '+x.targetName;
  if (x.byName) return x.byName+' 救起了你';
  if (x.targetName) return '救起 '+x.targetName;
  return '紧急救助';
}
