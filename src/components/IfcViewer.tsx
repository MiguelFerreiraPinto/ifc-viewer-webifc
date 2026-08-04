"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import * as WebIFC from "web-ifc";

export default function IfcViewer() {
  const containerRef = useRef<HTMLDivElement>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const ifcApiRef = useRef<WebIFC.IfcAPI | null>(null);
  const materialCacheRef = useRef<Map<string, THREE.MeshLambertMaterial>>(
    new Map(),
  );

  const [isWasmReady, setIsWasmReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [meshCount, setMeshCount] = useState<number>(0);
  const [showGrid, setShowGrid] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Monta a cena Three.js e inicializa o web-ifc uma única vez
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a24);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / container.clientHeight,
      0.1,
      5000,
    );
    camera.position.set(20, 20, 20);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controlsRef.current = controls;

    // Iluminação
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const directionalLight1 = new THREE.DirectionalLight(0xffffff, 1.2);
    directionalLight1.position.set(20, 40, 20);
    scene.add(directionalLight1);

    const directionalLight2 = new THREE.DirectionalLight(0x90b0ff, 0.5);
    directionalLight2.position.set(-20, -20, -20);
    scene.add(directionalLight2);

    const grid = new THREE.GridHelper(60, 60, 0x4f46e5, 0x334155);
    grid.position.y = -0.01;
    scene.add(grid);
    gridRef.current = grid;

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);
    modelGroupRef.current = modelGroup;

    let frameId: number;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    // Inicializa a engine web-ifc apontando para o WASM local
    const ifcApi = new WebIFC.IfcAPI();
    ifcApi.SetWasmPath("/wasm/", true);
    ifcApi
      .Init()
      .then(() => {
        ifcApiRef.current = ifcApi;
        setIsWasmReady(true);
      })
      .catch((err) => {
        console.error("Erro na inicialização do WASM:", err);
        setError(
          "Falha ao inicializar o motor web-ifc (WASM). Verifique a pasta public/wasm.",
        );
      });

    const handleResize = () => {
      if (!container || !cameraRef.current || !rendererRef.current) return;
      cameraRef.current.aspect =
        container.clientWidth / container.clientHeight;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(
        container.clientWidth,
        container.clientHeight,
      );
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      cancelAnimationFrame(frameId);
      controls.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
      // Limpa cache de materiais
      materialCacheRef.current.forEach((m) => m.dispose());
      materialCacheRef.current.clear();
    };
  }, []);

  const resetCameraView = () => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const modelGroup = modelGroupRef.current;
    const grid = gridRef.current;
    if (!camera || !controls || !modelGroup) return;

    const box = new THREE.Box3().setFromObject(modelGroup);
    if (!box.isEmpty()) {
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const radius = Math.max(size.x, size.y, size.z) || 10;

      // Alinha a grade exatamente na base inferior do modelo (box.min.y)
      // e ajusta a escala da grade para cobrir toda a área do projeto.
      if (grid) {
        grid.position.set(center.x, box.min.y - 0.02, center.z);
        const maxDimension = Math.max(size.x, size.z, 20);
        const gridScale = (maxDimension * 1.5) / 60;
        grid.scale.set(gridScale, 1, gridScale);
      }

      camera.position.set(
        center.x + radius * 1.5,
        center.y + radius * 1.5,
        center.z + radius * 1.5,
      );
      camera.near = Math.max(0.1, radius / 100);
      camera.far = Math.max(1000, radius * 100);
      camera.updateProjectionMatrix();

      controls.target.copy(center);
      controls.update();
    } else {
      if (grid) {
        grid.position.set(0, -0.01, 0);
        grid.scale.set(1, 1, 1);
      }
      camera.position.set(20, 20, 20);
      controls.target.set(0, 0, 0);
      controls.update();
    }
  };

  const toggleGrid = () => {
    if (gridRef.current) {
      gridRef.current.visible = !showGrid;
      setShowGrid(!showGrid);
    }
  };

  const processIfcFile = async (file: File) => {
    const ifcApi = ifcApiRef.current;
    const modelGroup = modelGroupRef.current;
    if (!file || !ifcApi || !modelGroup) return;

    setError(null);
    setIsLoading(true);
    setFileName(file.name);
    setMeshCount(0);

    // Remove qualquer modelo carregado anteriormente e limpa a memória das geometrias
    for (const child of [...modelGroup.children]) {
      modelGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
    }

    // Descarta e limpa o cache de materiais
    materialCacheRef.current.forEach((m) => m.dispose());
    materialCacheRef.current.clear();

    let modelID: number | null = null;

    try {
      const data = await file.arrayBuffer();
      const buffer = new Uint8Array(data);

      modelID = ifcApi.OpenModel(buffer, {
        COORDINATE_TO_ORIGIN: true,
      });

      if (modelID === -1 || modelID === undefined) {
        throw new Error(
          "Não foi possível abrir este arquivo IFC. O arquivo pode estar corrompido ou formato incompatível.",
        );
      }

      let count = 0;
      ifcApi.StreamAllMeshes(modelID, (flatMesh) => {
        const placedGeometries = flatMesh.geometries;

        for (let i = 0; i < placedGeometries.size(); i++) {
          const placedGeometry = placedGeometries.get(i);
          const geometry = geometryFromPlacedGeometry(
            ifcApi,
            modelID!,
            placedGeometry,
          );

          if (geometry) {
            const material = getCachedMaterial(
              placedGeometry.color,
              materialCacheRef.current,
            );
            const mesh = new THREE.Mesh(geometry, material);
            modelGroup.add(mesh);
            count++;
          }
        }
      });

      setMeshCount(count);

      // Centraliza e ajusta a câmera no modelo recém-carregado
      setTimeout(() => {
        resetCameraView();
      }, 50);
    } catch (err: unknown) {
      console.error(err);
      const message =
        err instanceof Error
          ? err.message
          : "Erro desconhecido ao carregar o arquivo IFC.";
      setError(message);
    } finally {
      if (modelID !== null && modelID !== -1) {
        try {
          ifcApi.CloseModel(modelID);
        } catch (closeErr) {
          console.warn("Aviso ao fechar modelo IFC:", closeErr);
        }
      }
      setIsLoading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processIfcFile(file);
      e.target.value = "";
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.name.toLowerCase().endsWith(".ifc")) {
      await processIfcFile(file);
    } else if (file) {
      setError("Por favor, selecione um arquivo válido com extensão .ifc");
    }
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-slate-950 font-sans select-none"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Overlay Drag and Drop */}
      {isDragging && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-blue-600/30 backdrop-blur-sm border-4 border-dashed border-blue-400">
          <div className="rounded-xl bg-slate-900/90 px-8 py-6 text-center text-white shadow-2xl">
            <svg
              className="mx-auto h-12 w-12 text-blue-400 mb-2 animate-bounce"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
            <p className="text-lg font-semibold">Solte o arquivo .IFC aqui</p>
          </div>
        </div>
      )}

      {/* Painel Principal de Controle */}
      <div className="absolute top-4 left-4 z-10 flex flex-col gap-3 rounded-xl border border-slate-700/50 bg-slate-900/80 p-4 text-slate-100 backdrop-blur-md shadow-xl max-w-sm w-full">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-bold text-blue-400 flex items-center gap-2">
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h5m-5 0V11m0 0H9m1 0h2m-2-4h2m-2 0H9"
              />
            </svg>
            Visualizador IFC
          </h1>
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
            web-ifc
          </span>
        </div>

        {/* Botão de Upload / Status do WASM */}
        {!isWasmReady ? (
          <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-300">
            <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
            Inicializando motor web-ifc (WASM)...
          </div>
        ) : (
          <label className="group relative flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg transition-all hover:bg-blue-500 active:scale-95 disabled:opacity-50">
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
              />
            </svg>
            <span>Importar IFC</span>
            <input
              type="file"
              accept=".ifc"
              className="hidden"
              disabled={isLoading}
              onChange={handleFileChange}
            />
          </label>
        )}

        {/* Status e Estatísticas do Modelo */}
        {isLoading && (
          <div className="flex items-center gap-3 rounded-lg bg-slate-800/80 p-3 border border-slate-700 text-xs">
            <svg
              className="h-5 w-5 animate-spin text-blue-400"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
            <div className="truncate">
              <p className="font-semibold text-slate-200">Processando IFC</p>
              <p className="truncate text-slate-400">{fileName}</p>
            </div>
          </div>
        )}

        {fileName && !isLoading && !error && (
          <div className="rounded-lg bg-slate-800/50 p-3 border border-slate-700/60 text-xs flex flex-col gap-1">
            <div className="flex justify-between items-center text-slate-300">
              <span className="truncate font-medium text-slate-200">
                {fileName}
              </span>
            </div>
            <div className="flex justify-between text-slate-400 text-[11px] pt-1 border-t border-slate-700/50">
              <span>Elementos 3D:</span>
              <span className="font-semibold text-blue-300">{meshCount}</span>
            </div>
          </div>
        )}

        {/* Mensagem de Erro */}
        {error && (
          <div className="rounded-lg bg-red-950/60 border border-red-800/60 p-3 text-xs text-red-300 flex items-start gap-2">
            <svg
              className="w-4 h-4 text-red-400 mt-0.5 flex-shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <span>{error}</span>
          </div>
        )}

        {/* Botões de Ação Visual */}
        <div className="flex gap-2 pt-1">
          <button
            onClick={resetCameraView}
            title="Resetar Câmera"
            className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 text-xs font-medium border border-slate-700 transition-colors"
          >
            <svg
              className="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
              />
            </svg>
            Resetar Vista
          </button>
          <button
            onClick={toggleGrid}
            title="Alternar Grade"
            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
              showGrid
                ? "bg-slate-800 text-blue-400 border-blue-500/50"
                : "bg-slate-900 text-slate-500 border-slate-800"
            }`}
          >
            Grade
          </button>
        </div>
      </div>

      {/* Dica de arrastar e soltar (no canto inferior direito) */}
      <div className="absolute bottom-4 right-4 z-10 text-xs text-slate-400/70 bg-slate-900/60 px-3 py-1.5 rounded-full border border-slate-800 backdrop-blur-sm pointer-events-none">
        Arraste um arquivo .ifc para visualizar
      </div>
    </div>
  );
}

/**
 * Reutiliza ou instancia materiais baseados nas componentes RGBA.
 */
function getCachedMaterial(
  color: WebIFC.Color,
  cache: Map<string, THREE.MeshLambertMaterial>,
): THREE.MeshLambertMaterial {
  const key = `${color.x.toFixed(3)}_${color.y.toFixed(3)}_${color.z.toFixed(
    3,
  )}_${color.w.toFixed(3)}`;

  let material = cache.get(key);
  if (!material) {
    material = new THREE.MeshLambertMaterial({
      color: new THREE.Color(color.x, color.y, color.z),
      transparent: color.w < 1,
      opacity: color.w,
      side: THREE.DoubleSide,
    });
    cache.set(key, material);
  }
  return material;
}

/**
 * Converte uma PlacedGeometry do web-ifc (ponteiros para memória WASM) em
 * uma THREE.BufferGeometry já com a transformação aplicada aos vértices.
 */
function geometryFromPlacedGeometry(
  ifcApi: WebIFC.IfcAPI,
  modelID: number,
  placedGeometry: WebIFC.PlacedGeometry,
): THREE.BufferGeometry | null {
  const ifcGeometry = ifcApi.GetGeometry(
    modelID,
    placedGeometry.geometryExpressID,
  );

  if (!ifcGeometry) return null;

  const vertexData = ifcApi.GetVertexArray(
    ifcGeometry.GetVertexData(),
    ifcGeometry.GetVertexDataSize(),
  );

  const rawIndexData = ifcApi.GetIndexArray(
    ifcGeometry.GetIndexData(),
    ifcGeometry.GetIndexDataSize(),
  );

  if (!vertexData || !rawIndexData || vertexData.length === 0) {
    ifcGeometry.delete?.();
    return null;
  }

  // CRÍTICO: Clona os dados do índice em um novo Uint32Array JS para garantir
  // a integridade da memória quando o WASM desalocar ou fechar a cena.
  const indexData = new Uint32Array(rawIndexData);

  const vertexCount = vertexData.length / 6;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);

  for (let i = 0; i < vertexCount; i++) {
    const srcIdx = i * 6;
    const dstIdx = i * 3;

    positions[dstIdx] = vertexData[srcIdx];
    positions[dstIdx + 1] = vertexData[srcIdx + 1];
    positions[dstIdx + 2] = vertexData[srcIdx + 2];

    normals[dstIdx] = vertexData[srcIdx + 3];
    normals[dstIdx + 1] = vertexData[srcIdx + 4];
    normals[dstIdx + 2] = vertexData[srcIdx + 5];
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indexData, 1));

  // Aplica a matriz de transformação do elemento
  const matrix = new THREE.Matrix4().fromArray(
    placedGeometry.flatTransformation,
  );
  geometry.applyMatrix4(matrix);

  ifcGeometry.delete?.();

  return geometry;
}

