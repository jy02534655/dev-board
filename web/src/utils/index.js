import { isNumber, isEmpty as lodashIsEmpty, isBoolean, isDate, forEach, isString, get, find, cloneDeep, assign, set, unset, defaults, castArray, isFunction, pickBy, findIndex, isArray, chain, hasIn } from 'lodash';

/**
 * 判断是否为空对象，空字符串，null
 * {},[],'',null会返回true
 * @export
 * @param {any} v
 * @return {boolean}
 */
export function isEmpty(v) {
  if (isNumber(v) || isBoolean(v) || isDate(v) || isFunction(v)) {
    // 只要是数字、布尔类型、时间、方法就不算空
    return false;
  }
  return lodashIsEmpty(v);
}

/**
 * 检查给定数据是否满足给定条件
 * @param {Object} data - 要检查的数据
 * @param {Array} condition - 条件集合（字符串数组或对象数组）
 * @return {Boolean}
 */
export function checkCondition(data, condition) {
  let is = true;
  if (!isEmpty(condition)) {
    const conditionList = castArray(condition);
    forEach(conditionList, (item) => {
      if (isString(item)) {
        is = get(data, item);
      } else {
        is = !!find([data], item);
      }
      if (!is) {
        return false;
      }
    });
  }
  return is;
}

/**
 * 清除对象中空数据
 * @export
 * @param {*} o
 * @return {*}
 */
export function clearObject(o) {
  return pickBy(o, (item) => !isEmpty(item));
}

export default {};
