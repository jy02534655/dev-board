/**
 * compositionTableData — 适用于列表的数据源管理（参考 dispatch-ui composition/table/Data.js）
 *
 * 基于数据代理 proxy（@/utils/proxy）统一管理分页、加载、刷新、删除后页码调整等。
 * 配合 el-table + el-pagination 使用，页面只需把 dataStore.data 绑到 :data、isLoading 绑到 v-loading。
 *
 * @param {Object} options - 配置
 * @param {Function} options.requestFun - 列表请求函数（返回 Promise，响应结构 { success, data, total }）
 * @param {Function} [options.delItemFun] - 删除单条函数（返回 Promise）
 * @param {Function} [options.delBatchFun] - 批量删除函数（返回 Promise）
 * @param {string} [options.idKey='id'] - 主键字段名
 * @param {string} [options.formRefName='formRef'] - 查询表单 ref 名称
 * @param {boolean} [options.addRefresh=false] - 新增成功后只刷新列表
 * @param {Function} [options.transformParams] - 请求参数转换
 * @param {Object} [options.defaultParams] - 默认查询参数
 * @param {number} [options.pageSize] - 默认每页条数（默认 10；卡片视图建议 24）
 * @param {number[]} [options.pageSizes] - 每页条数可选项（默认 [10, 20, 40, 60, 80, 100]；卡片视图建议 12 的倍数）
 * @param {string} [options.pageSizeKey] - 每页条数本地持久化 key（传入后记住用户上次选择）
 * @param {Object} [options.proxy] - 代理扩展配置（autoLoad、pageSize、reader 等）
 * @returns {Object} dataStore 数据源对象
 */
import { reactive, nextTick } from 'vue';
import { compositionViewForm } from '@/composition/view/Form';
import proxy from '@/utils/proxy';
import { assignIn, map, get, set, toNumber, toString, unset } from 'lodash';
import { clearObject, isEmpty, checkCondition } from '@/utils';

export function compositionTableData({
  requestFun,
  delItemFun,
  delBatchFun,
  idKey = 'id',
  formRefName = 'formRef',
  addRefresh = false,
  transformParams,
  defaultParams = {},
  pageSize = 10,
  pageSizes = [10, 20, 40, 60, 80, 100],
  pageSizeKey = '',
  gridOptions,
  ...config
} = {}) {
  // 每页条数：优先读取本地记住的用户选择，其次用传入的默认值
  const storageKey = pageSizeKey ? `devboard-page-size:${pageSizeKey}` : '';
  const savedPageSize = storageKey ? Number(localStorage.getItem(storageKey)) : 0;
  const initialPageSize = savedPageSize > 0 ? savedPageSize : pageSize;
  const mergedPageSizes = [...new Set([...pageSizes, initialPageSize])].sort((a, b) => a - b);

  // 数据代理
  const dataStore = reactive({
    // 可选分页页码集合
    pageSizes: mergedPageSizes,
    // 当前已选数据
    selection: [],
    // 列表数据
    data: [],
    // 请求状态
    isLoading: false,
    // 代理配置
    proxy: {
      defaultParams,
      requestFun,
      pageSize: initialPageSize,
      // dev-board 后端返回 { success, data, total }，与默认 reader 一致
      reader: {
        rootProperty: 'data',
        successProperty: 'success',
        totalProperty: 'total',
        messageProperty: 'message'
      },
      // 分页参数名：后端接收 page / limit
      limitParam: 'limit',
      pageParam: 'page'
    }
  });

  // 合并代理扩展配置
  assignIn(dataStore, config);
  // 初始化数据代理
  proxy.init(dataStore);

  // 记住用户选择的每页条数（仅当传入 pageSizeKey 时）
  if (storageKey) {
    const rawLoadPageSize = dataStore.loadPageSize;
    dataStore.loadPageSize = (size) => {
      if (size > 0) localStorage.setItem(storageKey, String(size));
      return rawLoadPageSize(size);
    };
  }

  // 表单操作
  const { resetForm } = compositionViewForm({ formRefName });

  const getParams = (params) => transformParams ? transformParams(params) : params;

  dataStore.transformParams = getParams;

  /** 按参数加载数据 */
  dataStore.loadByParams = (params) => {
    dataStore.load(getParams(params));
  };

  /** 重置查询表单并加载数据 */
  dataStore.resetFormAndLoad = (params) => {
    resetForm(formRefName);
    nextTick(() => {
      dataStore.loadByParams(params);
    });
  };

  /** 本地过滤数据源（memory 代理专用，classic 代理仅记录参数） */
  dataStore.filterByParams = (params = {}, options = {}) => {
    params = clearObject(params);
    const predicat = [];
    for (const key in params) {
      const type = options[key];
      const value = get(params, key);
      if (!isEmpty(value) && type) {
        switch (type) {
          case 'int':
            set(params, key, toNumber(value));
            break;
          case 'string':
            set(params, key, toString(value));
            break;
          case 'time': {
            const [start, end] = value;
            const fun = (data) => {
              const time = get(data, key);
              return time >= start && time <= end;
            };
            predicat.push(fun);
            unset(params, key);
            break;
          }
          case 'regex': {
            const reg = new RegExp(value);
            const fun = (data) => reg.test(get(data, key));
            predicat.push(fun);
            unset(params, key);
            break;
          }
          default:
            break;
        }
      }
    }
    predicat.push(params);
    if (typeof dataStore.filter === 'function') {
      dataStore.filter((item) => checkCondition(item, predicat));
    }
  };

  /** 调用函数，提交成功后刷新数据源 */
  dataStore.submitData = (fun, params, { message, refreshParams, refresh = true } = {}) => {
    return Promise.resolve(fun(params))
      .then((data) => {
        refresh && dataStore.refresh(refreshParams);
        return data;
      })
      .catch(() => {});
  };

  /** 删除单条 */
  dataStore.delItem = (row, { message = '确定删除当前项？', delCount = 1 } = {}) => {
    return dataStore
      .submitData(delItemFun, row[idKey], {
        message,
        refreshParams: { state: 2, delCount }
      });
  };

  /** 批量删除 */
  dataStore.delBatch = ({ joinString = '', message = '确定删除所选项？' } = {}) => {
    const { ids, length } = dataStore.getSelectionData({ iteratee: idKey, joinString });
    return dataStore
      .submitData(delBatchFun, ids, {
        message,
        refreshParams: { state: 2, delCount: length }
      });
  };

  /** 动态序号（跨页连续） */
  dataStore.computeIndex = (i) => {
    return i + 1 + dataStore.proxy.pageSize * (dataStore.proxy.page - 1);
  };

  /** 更新已选数据 */
  dataStore.updateSelection = (selection) => {
    dataStore.selection = selection;
  };

  /** 获取已选数据（转换后） */
  dataStore.getSelectionData = ({ iteratee = 'id', joinString } = {}) => {
    let ids = [];
    if (dataStore.selection.length) {
      ids = map(dataStore.selection, iteratee);
    }
    const length = ids.length;
    if (joinString) {
      ids = ids.join(joinString);
    }
    return { ids, length };
  };

  /**
   * 刷新数据源：新增重置查询表单并查询（页码归 1），编辑/删除按剩余数据调整页码
   * @param {Object} options - { state=1 新增/编辑/2删除, delCount=1 }
   */
  dataStore.refreshTable = ({ state = 1, delCount = 1 } = {}) => {
    if (state == 0 && !addRefresh) {
      dataStore.resetFormAndLoad();
    } else {
      dataStore.refresh({ state, delCount });
    }
  };

  /** 排序 */
  dataStore.sortBy = ({ prop, order }) => {
    let params;
    if (order) {
      params = { field: `${prop} ${order == 'ascending' ? 'asc' : 'desc'}` };
    }
    dataStore.sort(params);
  };

  return dataStore;
}
