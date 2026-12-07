/**
 * 上传 / 保存失败清单。
 * 每行用缩略图 + 日期地点认是哪一张（照片没有可靠的文件名可用），下面写失败原因。
 * 只负责展示和抛事件，重试逻辑留给页面。
 */
Component({
  properties: {
    show: { type: Boolean, value: false },
    title: { type: String, value: "这几张没成功" },
    // [{ thumb, takenAt, place, reason }]
    items: { type: Array, value: [] },
    retryText: { type: String, value: "" },
  },

  methods: {
    noop() {},

    close() {
      this.triggerEvent("close");
    },

    retry() {
      this.triggerEvent("retry", { items: this.data.items || [] });
    },
  },
});
