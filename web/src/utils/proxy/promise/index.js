import { BaseProxy } from '../core/base';
import { set, isFunction, defaultsDeep, ceil } from 'lodash';

// 默认配置参数
const defaultProxy = {
  // 每次加载几条数据，默认为10
  pageSize: 10,
  // 当前页码，默认为1
  page: 1,
  // 数据总数，禁止更改
  total: 0,
  // 分页每页显示条数字段名称，默认为limit，此参数传递到请求数据函数
  limitParam: 'limit',
  // 分页页码字段名称，默认为page，此参数传递到请求数据函数
  pageParam: 'page'
};

export class PromiseProxy extends BaseProxy {
  constructor(store) {
    defaultsDeep(store.proxy, defaultProxy);
    super(store);
    // 请求序号：并发时只采纳最新一次请求的响应（最新请求胜出，避免翻页/搜索被丢弃）
    this._requestSeq = 0;
  }

  /**
   * @description 请求数据（为子类预留可覆盖方法）
   * @param {*} proxy 代理
   * @return {*}
   */
  promiseReadData(proxy) {
    return this.readData(proxy);
  }

  /**
   * @description 请求数据并做通用逻辑处理，提供给子代理使用
   * @return {Promise}
   */
  readDataEnd(seq = this._requestSeq) {
    const me = this,
      proxy = me.proxy;
    // 请求数据
    return me
      .promiseReadData(proxy)
      .then((response) => {
        // 已有更新的请求发出：丢弃过期响应，不改状态、不触发回调
        if (seq !== me._requestSeq) return { __stale: true, response };
        const { total } = response;
        proxy.total = total;
        // 最大页码
        proxy.maxPage = ceil(total / proxy.pageSize);
        // 如果当前标识为重载数据，重置标识状态为false，预留扩展
        if (proxy.isReLoad) {
          proxy.isReLoad = false;
        }
        proxy.success && proxy.success(response, proxy, me);
        return response;
      })
      .catch((res) => {
        if (seq !== me._requestSeq) return { __stale: true, error: res };
        // 数据加载结束
        return Promise.reject({
          isError: true,
          res
        });
      });
  }

  /**
   * 根据代理配置加载数据
   * 这里不接收params是为了避免调整页码等参数时需要传参
   * @param {boolean} isSubLoad 是否是通过subLoad调用
   */
  loadByProxy(isSubLoad) {
    const me = this;
    const proxy = me.proxy;
    // 标识当前是否是通过subLoad调用
    // memory代理中用来判断是否从内存中读取数据
    proxy.isSubLoad = isSubLoad;
    // 最新请求胜出：不再因为 isLoading 丢弃翻页/搜索新请求，过期响应由请求序号拦截
    me.store.isLoading = true;
    const seq = ++me._requestSeq;

    const { pageSize, page, writerTransform, clearPageParams, beforLoad } = proxy;
    beforLoad && beforLoad(proxy);

    let { params = {} } = proxy;
    // 克隆一份请求参数，避免并发请求互相覆盖分页参数
    params = { ...params };
    if (!clearPageParams) {
      // 设置分页相关参数
      set(params, proxy.limitParam, pageSize);
      set(params, proxy.pageParam, page);
    }

    // 如果有请求数据前处理请求参数函数，执行它
    if (isFunction(writerTransform)) {
      // 有时候需要在请求前处理参数
      params = writerTransform(params, proxy);
    }

    // 设置代理参数
    proxy.params = params;
    return me.promiseReadDataEnd(seq);
  }

  /**
   * page重置为1并加载数据
   * @method subLoad
   */
  subLoad() {
    const me = this;
    me.proxy.page = 1;
    return me.loadByProxy(true);
  }

  /**
   * 加载下一页数据
   * @method loadNext
   */
  loadNext() {
    const me = this,
      proxy = me.proxy,
      page = proxy.page;
    // 如果正在加载，终止
    if (page) {
      proxy.page = page + 1;
      return me.loadByProxy();
    }
    return Promise.reject();
  }
}
