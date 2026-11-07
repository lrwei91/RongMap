const store = require('../../utils/store');

Page({
  data: { checking: true, error: '' },

  onShow() {
    this.enterMap();
  },

  async enterMap() {
    if (this.entering) return;
    this.entering = true;
    this.setData({ checking: true, error: '' });
    try {
      const result = await store.load(true);
      if (result.status !== 'ready') throw new Error(result.error || '暂时无法打开共享地图');
      wx.switchTab({ url: '/pages/map/map' });
    } catch (error) {
      this.setData({ checking: false, error: error.message });
    } finally {
      this.entering = false;
    }
  }
});
