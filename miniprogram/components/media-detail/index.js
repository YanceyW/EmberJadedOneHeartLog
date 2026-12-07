/**
 * 照片 / 视频详情弹层。
 * 展示行由调用方算好（rows: [{ label, value }]），这里只负责排版，
 * 免得同一个格式化逻辑在组件和页面里各写一份。
 */
Component({
  properties: {
    show: { type: Boolean, value: false },
    kind: { type: String, value: "image" },
    rows: { type: Array, value: [] },
  },

  data: {
    title: "照片详情",
  },

  observers: {
    kind(value) {
      this.setData({ title: value === "video" ? "视频详情" : "照片详情" });
    },
  },

  methods: {
    noop() {},

    close() {
      this.triggerEvent("close");
    },
  },
});
