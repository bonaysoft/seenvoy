import axios from "./axios";
import { count, db, query } from "./db";

export const fetch_config_dump = async (include_eds) => {
    let url = "/config_dump";
    if (include_eds) {
        url += "?include_eds";
    }

    return (await axios.get(url)).data.configs.map(config => { config.key = config["@type"]; return config })
}

export const sync_config_dump = async (include_eds) => {
    const configs = await fetch_config_dump(include_eds);
    console.log(configs);
    const cfg = new Configs(configs)

    try {
        await db.bootstrap.clear()
        await db.listeners.clear()
        await db.routes.clear()
        await db.clusters.clear()
        await db.endpoints.clear()
        const bootstrap = cfg.getBootstrapConfig();
        if (bootstrap) {
            await db.bootstrap.add(bootstrap);
        }
        await db.listeners.bulkAdd(cfg.getListenerConfigs())
        await db.routes.bulkAdd(cfg.getRouteConfigs())
        await db.clusters.bulkAdd(cfg.getClusterConfigs())
        await db.endpoints.bulkAdd(cfg.getEndpointConfigs())
    } catch (error) {
        console.log(error);
    }
}

export const statistic = async () => {
    return {
        listeners: await count('listeners'),
        routes: await count('routes'),
        clusters: await count('clusters'),
        endpoints: await count('endpoints'),
    }
}

export const bootstrapConfig = async () => {
    return await db.bootstrap.toCollection().last()
}

export const listenerConfigs = async (param) => { return query('listeners', param) }

export const routeConfigs = async (param) => { return query('routes', param) }

export const clusterConfigs = async (param) => { return query('clusters', param) }

export const endpointConfigs = async (param) => { return query('endpoints', param) }

export const inject = (key, value) => { return (el) => { el[key] = value; return el } }

export class Configs {
    configs;
    constructor(configs) {
        this.configs = configs || []
    }
    getBootstrapConfig() {
        const bcd = this.configs.find(d => d["@type"] && d["@type"].endsWith("BootstrapConfigDump"))
        return bcd ? bcd.bootstrap : null
    }
    getListenerConfigs() {
        const lcd = this.configs.find(d => d["@type"] && d["@type"].endsWith("ListenersConfigDump"))
        const configs = [];
        if (!lcd) return configs;
        if (lcd.hasOwnProperty('static_listeners') && Array.isArray(lcd.static_listeners)) {
            lcd.static_listeners.forEach(ln => { if (ln && ln.listener) { ln.listener._static = true; configs.push(ln.listener) } })
        }
        if (lcd.hasOwnProperty('dynamic_listeners') && Array.isArray(lcd.dynamic_listeners)) {
            lcd.dynamic_listeners.forEach(item => { if (item && item.active_state && item.active_state.listener) { configs.push(item.active_state.listener) } })
        }
        return configs.map(el => {
            el.traffic_direction = el.traffic_direction || 'UNSPECIFIED'
            return el;
        })
    }
    getRouteConfigs() {
        const rcd = this.configs.find(d => d["@type"] && d["@type"].endsWith("RoutesConfigDump"))
        const configs = [];
        if (!rcd) return configs;
        if (rcd.hasOwnProperty('static_route_configs') && Array.isArray(rcd.static_route_configs)) {
            rcd.static_route_configs.forEach(item => { if (item && item.route_config) { item.route_config._static = true; configs.push(item.route_config) } })
        }
        if (rcd.hasOwnProperty('dynamic_route_configs') && Array.isArray(rcd.dynamic_route_configs)) {
            rcd.dynamic_route_configs.forEach(item => { if (item && item.route_config) { configs.push(item.route_config) } })
        }
        return configs
    }
    getClusterConfigs() {
        const ccd = this.configs.find(d => d["@type"] && d["@type"].endsWith("ClustersConfigDump"))
        const configs = [];
        if (!ccd) return configs;
        if (ccd.hasOwnProperty('static_clusters') && Array.isArray(ccd.static_clusters)) {
            ccd.static_clusters.forEach(item => { if (item && item.cluster) { item.cluster._static = true; configs.push(item.cluster) } })
        }
        if (ccd.hasOwnProperty('dynamic_active_clusters') && Array.isArray(ccd.dynamic_active_clusters)) {
            ccd.dynamic_active_clusters.forEach(item => { if (item && item.cluster) { configs.push(item.cluster) } })
        }
        return configs
    }
    getEndpointConfigs() {
        const ecd = this.configs.find(d => d["@type"] && d["@type"].endsWith("EndpointsConfigDump"))
        const configs = [];
        if (!ecd) return configs;
        if (ecd.hasOwnProperty('static_endpoint_configs') && Array.isArray(ecd.static_endpoint_configs)) {
            ecd.static_endpoint_configs.forEach(item => { if (item && item.endpoint_config) { item.endpoint_config._static = true; configs.push(item.endpoint_config) } })
        }
        if (ecd.hasOwnProperty('dynamic_endpoint_configs') && Array.isArray(ecd.dynamic_endpoint_configs)) {
            ecd.dynamic_endpoint_configs.forEach(item => { if (item && item.endpoint_config) { configs.push(item.endpoint_config) } })
        }
        return configs
    }
}

export const listeners = async () => {
    return (await axios.get('/listeners?format=json')).data.listener_statuses;
}

export const clusterStatuses = async () => {
    return (await axios.get('/clusters?format=json')).data.cluster_statuses;
}

export const buildEndpointName = (endpoint) => {
    if (!endpoint || !endpoint.address) return 'unknown';
    const addr = endpoint.address;
    if (addr.socket_address) {
        return `${addr.socket_address.address}:${addr.socket_address.port_value}`;
    }
    if (addr.pipe) {
        return addr.pipe.path;
    }
    return 'unknown';
}

export * from "./relation";