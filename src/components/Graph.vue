<script>
import { defineComponent, ref } from 'vue';
import { onMounted, onUnmounted } from '@vue/runtime-core';
import { useConfigRelationship } from '../libs/envoy';
import { useGraph } from '../libs/echarts';

export default defineComponent({
  props: {
    modelValue: Object,
    close: Function,
  },
  setup(props) {
    const graph = useGraph();
    onMounted(async () => {
      try {
        console.log("Graph modelValue:", props.modelValue);
        const cfg = props.modelValue;
        if (!cfg) return;

        const rawCfg = { ...cfg };
        if (!rawCfg["@type"]) {
          rawCfg["@type"] = "type.googleapis.com/envoy.config.listener.v3.Listener";
        }

        const rdata = await useConfigRelationship(rawCfg);
        console.log("Graph relationship links:", rdata);

        let tMap = {};
        rdata.forEach(el => {
          if (el.target) tMap[el.target] = 1;
          if (el.source) tMap[el.source] = 1;
        });

        let data = Object.keys(tMap).map(key => {
          const cat = key.split(':')[0] || 'listener';
          return { name: key, category: cat };
        });
        console.log("Graph ECharts data:", data);

        graph.build("container", { data: data, links: rdata });
      } catch (err) {
        console.error("Error building graph:", err);
      }
    });

    onUnmounted(() => {
      graph.dispose();
    });

    const drawerVisible = ref(true);
    const onClose = () => {
      drawerVisible.value = false;
      if (props.close) props.close();
    };

    return {
      drawerVisible,
      onClose
    };
  },
});
</script>

<template>
  <a-drawer title="Graph" size="large" :visible="drawerVisible" @close="onClose" width="950" destroyOnClose>
    <div id="container" style="height: 100%; min-height: 500px;"></div>
  </a-drawer>
</template>

<style>
</style>
