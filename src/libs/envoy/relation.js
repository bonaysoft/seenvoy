import { db } from "./db";

const typeGetters = {
    "type.googleapis.com/envoy.extensions.filters.network.tcp_proxy.v3.TcpProxy": (obj) => {
        return { type: "cluster", value: obj.cluster };
    },
    "type.googleapis.com/envoy.config.filter.network.tcp_proxy.v2.TcpProxy": (obj) => {
        return { type: "cluster", value: obj.cluster };
    },
    "type.googleapis.com/envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager": (obj) => {
        if (obj.route_config) {
            return {
                type: "route",
                value: obj.route_config.name || 'Inline Route',
                inlineObj: obj.route_config
            };
        }
        return { type: "route", value: obj.rds?.route_config_name || 'Inline Route' };
    },
    "type.googleapis.com/envoy.config.filter.network.http_connection_manager.v2.HttpConnectionManager": (obj) => {
        if (obj.route_config) {
            return {
                type: "route",
                value: obj.route_config.name || 'Inline Route',
                inlineObj: obj.route_config
            };
        }
        return { type: "route", value: obj.rds?.route_config_name || 'Inline Route' };
    }
};

const listenerHandler = async (config) => {
    if (!config) return [];
    let chains = [];
    if (config.default_filter_chain) { chains.push(config.default_filter_chain); }
    if (config.filter_chains && Array.isArray(config.filter_chains)) { chains.push(...config.filter_chains); }

    const result = [];
    const listenerName = config.name || `${config.address?.socket_address?.address || 'listener'}_${config.address?.socket_address?.port_value || ''}`;

    for (const chain of chains) {
        if (!chain || !chain.filters) continue;
        for (const filter of chain.filters) {
            if (!filter) continue;
            let typedConfig = filter.typed_config;
            let fType = typedConfig ? typedConfig["@type"] : null;

            // Backward compatibility for Envoy v2 / legacy filter configuration
            if (!typedConfig && filter.config) {
                typedConfig = filter.config;
                if (filter.name && filter.name.includes('http_connection_manager')) {
                    fType = "type.googleapis.com/envoy.config.filter.network.http_connection_manager.v2.HttpConnectionManager";
                } else if (filter.name && filter.name.includes('tcp_proxy')) {
                    fType = "type.googleapis.com/envoy.config.filter.network.tcp_proxy.v2.TcpProxy";
                }
            }

            if (!fType || !typeGetters[fType]) continue;

            const target = typeGetters[fType](typedConfig);
            if (!target || !target.value) continue;

            const targetCfg = await findTargetConfig(target);
            if (targetCfg) {
                const links = await useConfigRelationship(targetCfg);
                result.push(...links);
            }
            result.push({ source: `listener: ${listenerName}`, target: `${target.type}: ${target.value}`, value: 1 });
        }
    }

    return result;
};

const routeHandler = async (config) => {
    const result = [];
    if (!config || !config.virtual_hosts) return result;
    const routeName = config.name || 'Inline Route';

    for (const vhost of config.virtual_hosts) {
        if (!vhost || !vhost.routes) continue;
        for (const route_entry of vhost.routes) {
            if (!route_entry) continue;

            if (route_entry.direct_response) {
                const dr = route_entry.direct_response;
                result.push({ source: `route: ${routeName}`, target: `directResponse: ${dr.status}`, value: 1 });
                continue;
            }

            if (route_entry.route) {
                const clusterTarget = route_entry.route.cluster || (route_entry.route.weighted_clusters?.clusters?.[0]?.name);
                if (clusterTarget) {
                    const targetCfg = await findTargetConfig({ type: 'cluster', value: clusterTarget });
                    if (targetCfg) {
                        const links = await useConfigRelationship(targetCfg);
                        result.push(...links);
                    }
                    result.push({ source: `route: ${routeName}`, target: `cluster: ${clusterTarget}`, value: 1 });
                }
            }
        }
    }
    return result;
};

const clusterHandler = async (config) => {
    if (!config) return [];

    // Check for inline load_assignment (LOGICAL_DNS, STRICT_DNS, STATIC clusters)
    if (config.load_assignment) {
        const targetCfg = await findTargetConfig({ type: 'endpoint', value: config.name, inlineObj: config.load_assignment });
        if (targetCfg) {
            return await useConfigRelationship(targetCfg);
        }
    }

    // Check for EDS clusters
    if (config.type === 'EDS' || config.eds_cluster_config) {
        const serviceName = config.eds_cluster_config?.service_name || config.name;
        const targetCfg = await findTargetConfig({ type: 'endpoint', value: serviceName });
        if (targetCfg) {
            return await useConfigRelationship(targetCfg);
        }
    }

    // Backward compatibility for static hosts (Envoy v2 legacy syntax: config.hosts)
    if (config.hosts && Array.isArray(config.hosts)) {
        const result = [];
        const clusterName = config.name || 'cluster';
        for (const host of config.hosts) {
            if (!host) continue;
            let addrStr = 'unknown';
            if (host.socket_address) {
                addrStr = `${host.socket_address.address}:${host.socket_address.port_value}`;
            } else if (host.address) {
                addrStr = host.address;
            } else if (host.pipe) {
                addrStr = host.pipe.path;
            }
            result.push({ source: `cluster: ${clusterName}`, target: `endpoint: ${addrStr}`, value: 1 });
        }
        if (result.length > 0) return result;
    }

    return [];
};

const endpointHandler = async (config) => {
    const result = [];
    if (!config || !config.endpoints) return result;

    const clusterName = config.cluster_name || 'cluster';

    for (const endpoint of config.endpoints) {
        if (!endpoint || !endpoint.lb_endpoints) continue;
        for (const lb_endpoint of endpoint.lb_endpoints) {
            if (!lb_endpoint || !lb_endpoint.endpoint) continue;
            const addr = lb_endpoint.endpoint.address;
            let targetStr = 'unknown';
            if (addr?.socket_address) {
                targetStr = `${addr.socket_address.address}:${addr.socket_address.port_value}`;
            } else if (addr?.pipe) {
                targetStr = addr.pipe.path;
            }
            result.push({ source: `cluster: ${clusterName}`, target: `endpoint: ${targetStr}`, value: 1 });
        }
    }
    return result;
};

const typeHandlers = {
    // Envoy v3
    'type.googleapis.com/envoy.config.listener.v3.Listener': listenerHandler,
    'type.googleapis.com/envoy.config.route.v3.RouteConfiguration': routeHandler,
    'type.googleapis.com/envoy.config.cluster.v3.Cluster': clusterHandler,
    'type.googleapis.com/envoy.config.endpoint.v3.ClusterLoadAssignment': endpointHandler,

    // Envoy v2 backward compatibility
    'type.googleapis.com/envoy.api.v2.Listener': listenerHandler,
    'type.googleapis.com/envoy.api.v2.RouteConfiguration': routeHandler,
    'type.googleapis.com/envoy.api.v2.Cluster': clusterHandler,
    'type.googleapis.com/envoy.api.v2.ClusterLoadAssignment': endpointHandler,
};

export const findTargetConfig = async (target) => {
    if (!target || !target.value) return null;

    if (target.type === 'route') {
        if (target.inlineObj) {
            const inlineRoute = { ...target.inlineObj };
            inlineRoute["@type"] = inlineRoute["@type"] || "type.googleapis.com/envoy.config.route.v3.RouteConfiguration";
            return inlineRoute;
        }
        const dbRoute = await db.routes.get({ name: target.value });
        return dbRoute || null;
    }

    if (target.type === 'cluster') {
        const dbCluster = await db.clusters.get({ name: target.value });
        return dbCluster || null;
    }

    if (target.type === 'endpoint') {
        if (target.inlineObj) {
            const inlineEp = { ...target.inlineObj };
            inlineEp["@type"] = inlineEp["@type"] || "type.googleapis.com/envoy.config.endpoint.v3.ClusterLoadAssignment";
            return inlineEp;
        }
        const dbEp = await db.endpoints.get({ cluster_name: target.value });
        return dbEp || null;
    }

    return null;
};

export const useConfigRelationship = async (cfg) => {
    if (!cfg || typeof cfg !== 'object') return [];
    const type = cfg["@type"] || "type.googleapis.com/envoy.config.listener.v3.Listener";
    let handler = typeHandlers[type];
    if (!handler) {
        if (type.endsWith('.Listener')) handler = listenerHandler;
        else if (type.endsWith('.RouteConfiguration')) handler = routeHandler;
        else if (type.endsWith('.Cluster')) handler = clusterHandler;
        else if (type.endsWith('.ClusterLoadAssignment')) handler = endpointHandler;
    }
    if (!handler) return [];
    return await handler(cfg);
};