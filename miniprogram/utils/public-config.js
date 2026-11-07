/**
 * 小程序公开配置。
 *
 * apiBase 指向已备案的自有域名。该域名必须同时登记在小程序后台
 * 「开发管理 → 开发设置 → 服务器域名」的 request 合法域名中；
 *
 * 这里只放公开地址，不放任何密钥：微信 AppSecret 和
 * 高德 Web 服务 key 一律只存在于服务端环境变量。
 */
module.exports = {
  apiBase: 'https://map.lrwei91.cn/api/v2',
  applicationId: 'rongmap-miniprogram'
};
