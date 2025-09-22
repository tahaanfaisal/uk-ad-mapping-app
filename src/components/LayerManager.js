/**
 * LayerManager - Loads AD plants from CSV (TSV tolerant), topojson boundaries,
 * shows individual pins per status, dynamic checkboxes, and proper toggle behavior.
 */
export class LayerManager {
    constructor(map) {
        this.map = map;
        this.layers = {};
        this.sources = {};
        this.layerGroups = {
            boundaries: ['lad', 'lpa'],
            adPlants: ['ad-plants'],
            manure: ['beef-fym', 'beef-slurry', 'dairy-fym', 'dairy-slurry', 'broilers', 'layers', 'pigs', 'sheep'],
            environmental: ['aonb', 'sssi', 'nvz', 'flood', 'alc'],
            infrastructure: ['dno', 'water', 'brownfield', 'nts', 'roads'],
            landRegistry: ['freehold']
        };
        this.activeLayers = new Set();
        this.dataSources = {
            adPlants: null,
            boundaries: null,
            manure: null,
            environmental: null,
            infrastructure: null,
            landRegistry: null
        };

        this._hoverPopup = null;

        // UI container id where checkboxes will be added (adjust if your template uses another)
        this.controlsContainerId = 'layer-controls';

        // Palette used for status colors
        this.palette = [
            "#16a34a", // green
            "#2563eb", // blue
            "#854ec2", // purple
            "#dc2626", // red
            "#ea580c", // orange
            "#0891b2", // teal
            "#6b7280", // gray
            "#d946ef", // pink
            "#f59e0b", // amber
            "#10b981"  // emerald
        ];

        // Map status value -> color & layer id
        this.statusInfo = {}; // { statusValue: { color, layerId, iconId } }
    }

    

    _sanitizeId(s) {
        return (s || '')
          .toString()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .substr(0, 40) || 'unknown';
      }

    normalizeGroupName(s) {
        // keep original status text but trim
        return (s || '').toString().trim();
    }

    /**
     * Initialize manager: load data and layers
     */
    async initialize() {
        try {
            if (!this.map) throw new Error('Map instance not available');

            // hide info panel until user clicks a site
            const info = document.getElementById('infopanel');
            if (info && !info.classList.contains('hidden')) {
                info.classList.add('hidden');
            }

            console.log('🔧 LayerManager initializing...');

            // load boundaries first (topojson)
            try {
                await this.loadBoundariesFromTopoJSON('/data/LADS.topojson', '/data/LPA.topojson');
            } catch (e) {
                console.warn('Could not load boundaries from topojson:', e);
            }

            // load AD plants CSV
            try {
                this.dataSources.adPlants = await this.loadADPlantsFromCSV('/data/ad_plants3.csv');
            } catch (e) {
                console.error('Failed to load AD plants CSV:', e);
                this.dataSources.adPlants = { type: 'FeatureCollection', features: [] };
            }

            // create layers
            await this.loadInitialLayers();

            // initialize land registry manager if present
            if (window.APP_STATE && window.APP_STATE.landRegistryManager) {
                try {
                    await window.APP_STATE.landRegistryManager.initialize(this.map);
                } catch (e) { /* ignore */ }
            }

            console.log('✅ LayerManager initialized');

        } catch (err) {
            console.error('❌ LayerManager.initialize error:', err);
            throw err;
        }
    }

    /**
     * Load TopoJSON boundary files and convert to GeoJSON using topojson-client
     * Expects files in public/data as specified.
     */
    async loadBoundariesFromTopoJSON(ladPath, lpaPath) {
        try {
            const topojsonLib = await import('topojson-client');
            const respLad = await fetch(ladPath);
            if (!respLad.ok) throw new Error(`Failed to fetch ${ladPath}: ${respLad.status}`);
            const ladTopo = await respLad.json();

            const respLpa = await fetch(lpaPath);
            if (!respLpa.ok) throw new Error(`Failed to fetch ${lpaPath}: ${respLpa.status}`);
            const lpaTopo = await respLpa.json();

            const ladObjKey = Object.keys(ladTopo.objects || {})[0];
            const lpaObjKey = Object.keys(lpaTopo.objects || {})[0];

            if (!ladObjKey || !lpaObjKey) {
                console.warn('TopoJSON objects missing keys - cannot convert to GeoJSON');
                this.dataSources.boundaries = { lad: { type: 'FeatureCollection', features: [] }, lpa: { type: 'FeatureCollection', features: [] } };
                return;
            }

            const ladGeo = topojsonLib.feature(ladTopo, ladTopo.objects[ladObjKey]);
            const lpaGeo = topojsonLib.feature(lpaTopo, lpaTopo.objects[lpaObjKey]);

            this.dataSources.boundaries = { lad: ladGeo, lpa: lpaGeo };

            // Immediately add boundary layers so they appear
            await this.addBoundaryLayer('lad', ladGeo);
            await this.addBoundaryLayer('lpa', lpaGeo);

            console.log('✅ Boundaries loaded from TopoJSON');
        } catch (err) {
            console.error('❌ Error loading topojson boundaries:', err);
            throw err;
        }
    }

    /**
     * Load AD plants CSV (auto-detects delimiter)
     * Expects columns Latitude and Longitude (case variants supported).
     */
    async loadADPlantsFromCSV(csvPath) {
        const self = this;   // 👈 capture reference to LayerManager
        return new Promise((resolve, reject) => {
          Papa.parse(csvPath, {
            download: true,
            header: true,
            skipEmptyLines: true,
            complete: (res) => {
              const features = [];
              const seenStatuses = new Set();
      
              res.data.forEach((row, i) => {
                const lat = parseFloat(row.Latitude);
                const lon = parseFloat(row.Longitude);
                if (isNaN(lat) || isNaN(lon)) return; // skip bad coords
      
                const statusRaw = row.Status || '';
                const status = self.normalizeGroupName(statusRaw); // 👈 use self, not this
                seenStatuses.add(status);
      
                features.push({
                  type: "Feature",
                  geometry: { type: "Point", coordinates: [lon, lat] },
                  properties: { ...row, Status: status }
                });
              });
      
              // assign colors per status
              let idx = 0;
              for (const s of Array.from(seenStatuses)) {
                const color = self.palette[idx % self.palette.length];
                const safeId = `status-${idx}-${self._sanitizeId(s)}`;
                self.statusInfo[s] = {
                  color,
                  layerId: `ad-${safeId}`,
                  iconId: `pin-${safeId}`
                };
                idx++;
              }
      
              console.log(`✅ AD Plants parsed: ${features.length} features, ${Object.keys(self.statusInfo).length} status groups`);
      
              resolve({ type: "FeatureCollection", features });
            },
            error: (err) => reject(err)
          });
        });
      }
      


    /**
     * Load initial layers: boundaries already added in topojson loader if available
     * Add AD plant layers (non-clustered)
     */
    async loadInitialLayers() {
        try {
            // AD plants
            await this.loadADPlantsLayer();

            // placeholder layers
            await this.loadPlaceholderLayers();

            console.log('✅ Initial layers created');
        } catch (err) {
            console.error('❌ loadInitialLayers error:', err);
            throw err;
        }
    }

    async addBoundaryLayer(layerId, data) {
        try {
            const sourceId = `source-${layerId}`;
            const layerName = `layer-${layerId}`;

            if (!this.map.getSource(sourceId)) {
                this.map.addSource(sourceId, { type: 'geojson', data });
            } else {
                this.map.getSource(sourceId).setData(data);
            }

            if (!this.map.getLayer(layerName)) {
                this.map.addLayer({
                    id: layerName,
                    type: 'line',
                    source: sourceId,
                    paint: {
                        'line-color': '#87CEEB',
                        'line-width': 1.5
                    }
                });
            }

            this.sources[layerId] = sourceId;
            this.layers[layerId] = layerName;
            try { this.map.setLayoutProperty(layerName, 'visibility', 'none'); this.activeLayers.add(layerId); } catch (e) {}
            console.log(`✅ Boundary layer added: ${layerId}`);
        } catch (err) {
            console.error(`❌ addBoundaryLayer ${layerId} error:`, err);
        }
    }

    /**
     * Build AD plant layers from parsed GeoJSON in this.dataSources.adPlants
     */
    async loadADPlantsLayer() {
        try {
            const data = this.dataSources.adPlants || { type: 'FeatureCollection', features: [] };
            const sourceId = 'source-ad-plants';

            // ensure highlight source exists
            if (!this.map.getSource('plant-highlight')) {
                this.map.addSource('plant-highlight', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
                this.map.addLayer({
                    id: 'plant-highlight',
                    type: 'circle',
                    source: 'plant-highlight',
                    paint: {
                        'circle-radius': 14,
                        'circle-color': '#facc15',
                        'circle-stroke-width': 2,
                        'circle-stroke-color': '#eab308'
                    }
                });
            }

            // add or update ad plants source (no clustering)
            if (!this.map.getSource(sourceId)) {
                this.map.addSource(sourceId, { type: 'geojson', data: data, cluster: false });
            } else {
                this.map.getSource(sourceId).setData(data);
            }
            this.sources['ad-plants'] = sourceId;

            // create icon images per status
            await this._createIconsForStatuses();

            // create one symbol layer per status
            const statuses = Object.keys(this.statusInfo);
            statuses.forEach(status => {
                const info = this.statusInfo[status];
                const layerId = info.layerId;
                if (!this.map.getLayer(layerId)) {
                    this.map.addLayer({
                        id: layerId,
                        type: 'symbol',
                        source: sourceId,
                        filter: ['==', ['get', 'Status'], status],
                        layout: {
                            'icon-image': info.iconId,
                            'icon-size': 0.9,
                            'icon-allow-overlap': true
                        }
                    });

                    // click handler
                    this.map.on('click', layerId, (e) => {
                        const f = e.features && e.features[0];
                        if (!f) return;

                        // highlight feature
                        try {
                            this.map.getSource('plant-highlight').setData({ type: 'FeatureCollection', features: [f] });
                        } catch (err) {}

                        // zoom to feature
                        try {
                            const coords = f.geometry.coordinates;
                            this.map.easeTo({ center: coords, zoom: Math.max(this.map.getZoom(), 12), duration: 400 });
                        } catch (err) {}

                        // show info panel (only on click)
                        const props = f.properties || {};
                        const infoPanel = document.getElementById('infopanel');
                        if (infoPanel && infoPanel.classList.contains('hidden')) {
                            infoPanel.classList.remove('hidden');
                        }

                        // call global helper if present
                        if (typeof window.openInfoPanel === 'function') {
                            try { 
                              window.openInfoPanel({
                                "Site name": props["Site name"] || "N/A",
                                "Capacity": props["Capacity(kWe)"] || "N/A",
                                "Status": props["Status"] || "N/A",
                                "Type": props["Type"] || "N/A"
                              }); 
                            } catch (err) {}
                          }
                        // also emit event
                        window.dispatchEvent(new CustomEvent('adplant-clicked', { detail: props }));
                    });

                    // hover popup
                    this.map.on('mouseenter', layerId, (e) => {
                        this.map.getCanvas().style.cursor = 'pointer';
                        const f = e.features && e.features[0];
                        if (!f) return;
                        const name = f.properties && (f.properties['Site name'] || f.properties['name'] || 'AD Plant');
                        const popup = new window.maplibregl.Popup({ closeButton: false, closeOnClick: false })
                            .setLngLat(f.geometry.coordinates)
                            .setHTML(`<div style="font-size:12px;font-weight:600;">${name}</div>`)
                            .addTo(this.map);
                        this._hoverPopup = popup;
                        if (this._hoverPopup) this._hoverPopup.remove();
                        this._hoverPopup = new window.maplibregl.Popup({ closeButton: false, closeOnClick: false })
                        .setLngLat(f.geometry.coordinates)
                        .setHTML(`<div style="font-size:12px;font-weight:600;">${name}</div>`)
                        .addTo(this.map);
                    });
                    this.map.on('mouseleave', layerId, () => {
                        this.map.getCanvas().style.cursor = '';
                        if (this._hoverPopup) { try { this._hoverPopup.remove(); } catch (e) {} this._hoverPopup = null; }
                        if (this._hoverPopup) {
                            this._hoverPopup.remove();
                            this._hoverPopup = null;
                          }
                    });
                } // end if layer exists
            });

            // store refs
            this.layers['ad-plants'] = statuses.map(s => this.statusInfo[s].layerId);

            // 🚫 Do not auto-show AD plants at startup
            this.layers['ad-plants'].forEach(id => {
            try { this.map.setLayoutProperty(id, 'visibility', 'none'); } catch (e) {}
            });
            this.activeLayers.delete('ad-plants');

// Log total features vs. visible layers for debugging
console.log(`AD plants available: ${data.features.length}, but hidden until checkbox enabled`);


            // create controls (checkboxes) for each status under the sidebar controls container
            this._createStatusCheckboxControls();

            console.log('✅ AD plants layers created (individual pins)');
        } catch (err) {
            console.error('❌ loadADPlantsLayer error:', err);
            throw err;
        }
    }

    async _createIconsForStatuses() {
        const sourceId = this.sources['ad-plants'];
        if (!sourceId) return;
        for (const [status, info] of Object.entries(this.statusInfo)) {
            const iconId = info.iconId;
            if (!this.map.hasImage(iconId)) {
                // SVG pin
                const svg = this._makePinSVG(info.color, 30);
                const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
                await new Promise((resolve) => {
                    const img = new Image(30, 30);
                    img.crossOrigin = 'anonymous';
                    img.onload = () => {
                        try { this.map.addImage(iconId, img, { pixelRatio: 2 }); } catch (e) {}
                        resolve();
                    };
                    img.onerror = () => resolve();
                    img.src = url;
                });
            }
        }
    }

    _makePinSVG(color, size = 30) {
        const cx = size / 2;
        const circleR = Math.max(2, Math.floor(size / 8));
        // simple pin shape
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
            <path d="M${cx} 0 C${cx-6} 0 ${cx-11} 5 ${cx-11} 11 C${cx-11} ${11 + (size/3)} ${cx} ${size} ${cx} ${size} C${cx} ${size} ${cx + 11} ${11 + (size/3)} ${cx + 11} 11 C${cx + 11} 5 ${cx+6} 0 ${cx} 0 Z" fill="${color}" stroke="white" stroke-width="2"/>
            <circle cx="${cx}" cy="${11}" r="${circleR}" fill="white"/>
        </svg>`;
    }

    _createStatusCheckboxControls() {
        try {
            const container = document.getElementById(this.controlsContainerId);
            if (!container) return;

            // Append or update AD Facilities section
            // We will create a details/summary block
            let adBlock = container.querySelector('#ad-facilities-block');
            if (!adBlock) {
                adBlock = document.createElement('div');
                adBlock.id = 'ad-facilities-block';
                adBlock.className = 'mb-3';
                container.prepend(adBlock);
            }
            // build HTML for statuses
            const statuses = Object.keys(this.statusInfo);
            adBlock.innerHTML = `
                <details open>
                  <summary class="font-bold">AD Facilities</summary>
                  <div id="ad-facilities-controls" class="ml-3 mt-2 space-y-1"></div>
                </details>
            `;

            const controls = adBlock.querySelector('#ad-facilities-controls');
            controls.innerHTML = ''; // clear

            statuses.forEach(status => {
                const info = this.statusInfo[status];
                const checkboxId = `cb-${info.layerId}`;
                const wrapper = document.createElement('label');
                wrapper.style.display = 'flex';
                wrapper.style.alignItems = 'center';
                wrapper.style.gap = '8px';
                wrapper.innerHTML = `
                  <input type="checkbox" id="${checkboxId}" data-layer="${info.layerId}" />

                  <span style="width:12px;height:12px;display:inline-block;background:${info.color};border-radius:2px;"></span>
                  <span style="font-size:12px;">${status || '(no status)'}</span>
                `;
                controls.appendChild(wrapper);

                // event handler
                const cb = wrapper.querySelector(`#${checkboxId}`);
                cb.addEventListener('change', (e) => {
                    const visible = e.target.checked ? 'visible' : 'none';
                    const layerId = e.target.dataset.layer;
                    if (!layerId) return;
                    if (this.map.getLayer(layerId)) {
                        try { this.map.setLayoutProperty(layerId, 'visibility', visible); } catch (err) {}
                    }
                    // maintain activeLayers membership of 'ad-plants' overall if any sublayer visible
                    const anyVisible = statuses.some(s => {
                        const lid = this.statusInfo[s].layerId;
                        try { return this.map.getLayoutProperty(lid, 'visibility') === 'visible'; } catch (e) { return false; }
                    });
                    if (anyVisible) this.activeLayers.add('ad-plants'); else this.activeLayers.delete('ad-plants');
                });
            });
        } catch (err) {
            console.warn('Could not create AD facilities checkbox controls:', err);
        }
    }

    /**
     * Placeholder layers (unchanged logic)
     */
    async loadPlaceholderLayers() {
        try {
            await this.addPlaceholderLayer('beef-fym', 'manure', '#8b4513');
            await this.addPlaceholderLayer('beef-slurry', 'manure', '#a0522d');
            await this.addPlaceholderLayer('dairy-fym', 'manure', '#cd853f');
            await this.addPlaceholderLayer('dairy-slurry', 'manure', '#deb887');
            await this.addPlaceholderLayer('broilers', 'manure', '#f4a460');
            await this.addPlaceholderLayer('layers', 'manure', '#daa520');
            await this.addPlaceholderLayer('pigs', 'manure', '#b8860b');
            await this.addPlaceholderLayer('sheep', 'manure', '#d2691e');

            await this.addPlaceholderLayer('aonb', 'environmental', '#228b22');
            await this.addPlaceholderLayer('sssi', 'environmental', '#32cd32');
            await this.addPlaceholderLayer('nvz', 'environmental', '#90ee90');
            await this.addPlaceholderLayer('flood', 'environmental', '#4169e1');
            await this.addPlaceholderLayer('alc', 'environmental', '#20b2aa');

            await this.addPlaceholderLayer('dno', 'infrastructure', '#ff4500');
            await this.addPlaceholderLayer('water', 'infrastructure', '#00bfff');
            await this.addPlaceholderLayer('brownfield', 'infrastructure', '#8b4513');
            await this.addPlaceholderLayer('nts', 'infrastructure', '#ff6347');

            await this.addRoadNetworkLayer();
            console.log('✅ Placeholder layers loaded');
        } catch (err) {
            console.error('❌ loadPlaceholderLayers error:', err);
        }
    }

    async addPlaceholderLayer(layerId, category, color) {
        try {
            const sourceId = `source-${layerId}`;
            const layerName = `layer-${layerId}`;
            const placeholderData = {
                type: 'FeatureCollection',
                features: [{
                    type: 'Feature',
                    properties: { name: layerId, category },
                    geometry: { type: 'Point', coordinates: [-1.9 + Math.random() * 0.1, 53.0 + Math.random() * 0.1] }
                }]
            };
            if (!this.map.getSource(sourceId)) this.map.addSource(sourceId, { type: 'geojson', data: placeholderData });
            if (!this.map.getLayer(layerName)) {
                this.map.addLayer({
                    id: layerName,
                    type: 'circle',
                    source: sourceId,
                    paint: { 'circle-radius': 4, 'circle-color': color, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1 }
                });
            }
            this.sources[layerId] = sourceId;
            this.layers[layerId] = layerName;
            try { this.map.setLayoutProperty(layerName, 'visibility', 'none'); } catch (e) {}
        } catch (err) {
            console.error(`❌ addPlaceholderLayer ${layerId} error:`, err);
        }
    }

    async addRoadNetworkLayer() {
        try {
            const roadData = this.generateMockRoadData();
            const sourceId = 'roads-source';
            if (!this.map.getSource(sourceId)) this.map.addSource(sourceId, { type: 'geojson', data: roadData, lineMetrics: true });

            const layersToAdd = [
                { id: 'roads-m', filter: ['==', ['get', 'road_class'], 'M'], paint: { 'line-color': '#e74c3c', 'line-width': 4, 'line-opacity': 0.8 } },
                { id: 'roads-a', filter: ['==', ['get', 'road_class'], 'A'], paint: { 'line-color': '#f39c12', 'line-width': 3, 'line-opacity': 0.8 } },
                { id: 'roads-b', filter: ['==', ['get', 'road_class'], 'B'], paint: { 'line-color': '#f1c40f', 'line-width': 2, 'line-opacity': 0.7 } },
                { id: 'roads-minor', filter: ['==', ['get', 'road_class'], 'Minor'], paint: { 'line-color': '#95a5a6', 'line-width': 1, 'line-opacity': 0.6 } }
            ];
            layersToAdd.forEach(l => {
                if (!this.map.getLayer(l.id)) {
                    this.map.addLayer({ id: l.id, type: 'line', source: sourceId, filter: l.filter, paint: l.paint, layout: { 'visibility': 'none' } });
                }
            });
            this.sources['roads'] = sourceId;
            this.layers['roads'] = ['roads-m', 'roads-a', 'roads-b', 'roads-minor'];
        } catch (err) {
            console.error('❌ addRoadNetworkLayer error:', err);
        }
    }

    generateMockRoadData() {
        const features = [];
        const roadClasses = ['M', 'A', 'B', 'Minor'];
        const roadNames = {
            'M': ['M1', 'M25', 'M4', 'M6', 'M40'],
            'A': ['A1', 'A40', 'A34', 'A413', 'A4010'],
            'B': ['B480', 'B481', 'B4009', 'B4011'],
            'Minor': ['Station Road', 'High Street', 'Church Lane', 'Mill Road']
        };
        for (let i = 0; i < 100; i++) {
            const roadClass = roadClasses[Math.floor(Math.random() * roadClasses.length)];
            const roadName = roadNames[roadClass][Math.floor(Math.random() * roadNames[roadClass].length)];
            const startLng = -6 + Math.random() * 8;
            const startLat = 50 + Math.random() * 10;
            const endLng = startLng + (Math.random() - 0.5) * 0.1;
            const endLat = startLat + (Math.random() - 0.5) * 0.1;
            features.push({
                type: 'Feature',
                properties: { road_class: roadClass, road_name: roadName, surface: Math.random() > 0.1 ? 'paved' : 'unpaved', access: 'public' },
                geometry: { type: 'LineString', coordinates: [[startLng, startLat], [endLng, endLat]] }
            });
        }
        return { type: 'FeatureCollection', features };
    }

    /**
     * Toggle layer visibility. Handles multi-layer entries (arrays) properly.
     */
    toggleLayer(layerId) {
        try {
            if (layerId === 'roads') {
                const roadLayers = this.layers[layerId];
                if (Array.isArray(roadLayers)) {
                    const firstVisibility = this.map.getLayoutProperty(roadLayers[0], 'visibility');
                    const newVisibility = firstVisibility === 'visible' ? 'none' : 'visible';
                    roadLayers.forEach(id => { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', newVisibility); });
                    if (newVisibility === 'visible') this.activeLayers.add(layerId); else this.activeLayers.delete(layerId);
                    return;
                }
            } else if (layerId === 'freehold') {
                if (window.APP_STATE && window.APP_STATE.landRegistryManager) {
                    window.APP_STATE.landRegistryManager.toggleLayer();
                    return;
                }
            }

            if (!this.layers[layerId]) {
                console.warn(`⚠️ Layer ${layerId} not found`);
                return;
            }

            const layerRefs = Array.isArray(this.layers[layerId]) ? this.layers[layerId] : [this.layers[layerId]];
            const firstLayer = layerRefs[0];
            let isVisible = false;
            try { isVisible = this.map.getLayoutProperty(firstLayer, 'visibility') === 'visible'; } catch (e) { isVisible = false; }
            const newVisibility = isVisible ? 'none' : 'visible';
            layerRefs.forEach(id => { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', newVisibility); });

            if (newVisibility === 'visible') this.activeLayers.add(layerId); else this.activeLayers.delete(layerId);
        } catch (err) {
            console.error(`❌ toggleLayer(${layerId}) error:`, err);
        }
    }

    toggleLayerGroup(groupId) {
        try {
            const layers = this.layerGroups[groupId];
            if (!layers) {
                console.warn(`⚠️ Layer group ${groupId} not found`);
                return;
            }
            const allVisible = layers.every(layerId => this.activeLayers.has(layerId));
            const newVisibility = allVisible ? 'none' : 'visible';
            layers.forEach(layerId => {
                const layerRefs = this.layers[layerId];
                if (!layerRefs) return;
                const ids = Array.isArray(layerRefs) ? layerRefs : [layerRefs];
                ids.forEach(id => { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', newVisibility); });
                if (newVisibility === 'visible') this.activeLayers.add(layerId); else this.activeLayers.delete(layerId);
            });
        } catch (err) {
            console.error(`❌ toggleLayerGroup(${groupId}) error:`, err);
        }
    }

    isLayerVisible(layerId) {
        if (!this.layers[layerId]) return false;
        const layerRefs = Array.isArray(this.layers[layerId]) ? this.layers[layerId] : [this.layers[layerId]];
        try { return this.map.getLayoutProperty(layerRefs[0], 'visibility') === 'visible'; } catch (e) { return false; }
    }

    getActiveLayers() {
        return Array.from(this.activeLayers);
    }

    updateLayerData(layerId, newData) {
        try {
            if (!this.sources[layerId]) {
                console.warn(`⚠️ Source for layer ${layerId} not found`);
                return;
            }
            const source = this.map.getSource(this.sources[layerId]);
            if (source && source.setData) {
                source.setData(newData);
            }
        } catch (err) {
            console.error(`❌ updateLayerData(${layerId}) error:`, err);
        }
    }

    removeLayer(layerId) {
        try {
            const layerRefs = this.layers[layerId];
            if (layerRefs) {
                const ids = Array.isArray(layerRefs) ? layerRefs : [layerRefs];
                ids.forEach(id => { if (this.map.getLayer(id)) this.map.removeLayer(id); });
                delete this.layers[layerId];
            }
            if (this.sources[layerId]) {
                try { this.map.removeSource(this.sources[layerId]); } catch (e) {}
                delete this.sources[layerId];
            }
            this.activeLayers.delete(layerId);
        } catch (err) {
            console.error(`❌ removeLayer(${layerId}) error:`, err);
        }
    }

    clearAllLayers() {
        try {
            Object.keys(this.layers).forEach(layerId => this.removeLayer(layerId));
            this.activeLayers.clear();
        } catch (err) {
            console.error('❌ clearAllLayers error:', err);
        }
    }

    // helper to set highlight contents
    setHighlight(sourceId, feature) {
        try {
            if (this.map.getSource(sourceId)) {
                this.map.getSource(sourceId).setData({ type: 'FeatureCollection', features: [feature] });
            }
        } catch (err) {}
    }
}

window.openInfoPanel = function (props) {
    const panel = document.getElementById("infopanel");
    const content = document.getElementById("info-content");
    if (!panel || !content) return;
  
    panel.classList.remove("hidden");
    content.innerHTML = `
      <h3 class="text-base font-bold">${props["Site name"] || "N/A"}</h3>
      <p class="text-xs mb-2">
        <b>Capacity:</b> ${props["Capacity(kWe)"] || "N/A"}<br/>
        <b>Status:</b> ${props["Status"] || "N/A"}<br/>
        <b>Type:</b> ${props["Type"] || "N/A"}
      </p>
    `;
  };
