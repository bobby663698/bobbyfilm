# 按画面需求选实现

整个片段平移时用主文件 CSS 的 translate、scale、rotate 和 @keyframes，时长可引用 var(--clip-length)。不要用 transform 或改变 left/top 做片段动画。切换不需要叠画时相邻片段首尾相接，只有确需叠画才另排轨道。

仅关键词回稳时，在已有字幕页把被强调词包入 inline-block 的 span，保留前后空格和标点。将以下函数接入该页已有 draw(t)，避免重复创建 window.bobby。start 为词在页面中的实际出现时刻，settle 为选定回稳时间，单位秒。文字内容已经由外层按实际时窗控制显隐。

```js
function settleWord(el, t, start, settle, distance) {
  const p = settle > start ? Math.min(1, Math.max(0, (t-start)/(settle-start))) : 1;
  el.style.translate = '0 ' + (t < start ? 0 : distance * (1-p)**3) + 'px';
}
```

不要用播放循环或随机时钟。若词出现前不得显示，为该词单独设置 visibility，确保回拖时复原。首次渲染前等字体就绪。音效位于主文件音轨，正向原速时成片秒为 at + 页内秒 − 页面入点。

EP06 的特效数量和字体仅为案例；EP06 重建版 episode_02 获有条件肯定，后续 delivery_02 不能自动继承。参阅 AI剪辑项目 docs/learning/EP06_REVIEW.md。短句放不下完整静止阅读时段就取消动作，不能吞字。
