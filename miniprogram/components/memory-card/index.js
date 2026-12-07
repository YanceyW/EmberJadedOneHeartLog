Component({
  properties: {
    cover: { type: String, value: "" },
    title: { type: String, value: "" },
    meta: { type: String, value: "" },
    sub: { type: String, value: "" },
    badge: { type: String, value: "" },
    tone: { type: String, value: "album" },
    empty: { type: Boolean, value: false },
  },
  methods: {
    onTap() {
      this.triggerEvent("open");
    },
  },
});
