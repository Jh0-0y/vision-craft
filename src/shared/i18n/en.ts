/** Base dictionary. Every other locale is typed `Dict`, so a missing key fails `yarn typecheck`. */
export const en = {
  settings: {
    languageNote: "Menus and screens switch right away. No restart needed.",
    title: "Settings",
    tabs: { general: "General", workspace: "Workspace", updates: "Updates" },
    theme: "Theme",
    language: "Language",
    launchAtLogin: "Launch at login",
    system: "System",
    light: "Light",
    dark: "Dark",
  },
  updates: {
    currentVersion: "Current version",
    autoNote: "Checks for a new version when the app opens",
    title: "Updates",
    version: (v: string) => `Version ${v}`,
    check: "Check for Updates",
    restart: "Restart to Update",
    auto: "Automatically check for updates",
    idle: "Not checked yet",
    checking: "Checking…",
    upToDate: "Up to date",
    ready: (v: string) => `Version ${v} is ready`,
    failed: "Update check failed",
  },
  workspace: {
    location: "Location",
    changeNote: "Changing the workspace folder reopens the app on that folder.",
    firstRunTitle: "Choose a workspace folder",
    firstRunBody:
      "VisionCraft keeps your datasets, labels and models in one folder.",
    defaultLocation: "Documents › VisionCraft",
    createHere: "Create Here",
    pickOther: "Choose Another Folder…",
    openExisting: "Open Existing Workspace…",
    unavailableTitle: "Workspace folder not found",
    retry: "Look Again",
    current: "Workspace folder",
    notChosen: "Not chosen",
    change: "Change Workspace Folder…",
    changing: "Changing…",
  },
  datasets: {
    datasetCount: (n: number) => (n === 1 ? "1 dataset" : `${n} datasets`),
    workspaceMenu: "Workspace menu",
    changeWorkspace: "Change Workspace Folder…",
    hideSidebar: "Hide Sidebar",
    showSidebar: "Show Sidebar",
    importMenu: "Add",
    listTools: "Image list tools",
    stateFilter: "Filter by label state",
    labelCount: (n: number) => (n === 1 ? "1 label" : `${n} labels`),
    noDatasetsTitle: "No datasets yet",
    noImagesTitle: "No images",
    dropInto: (name: string) => `Drop to add to ${name}`,
    dropNote:
      "Drop anywhere in the window to add to this dataset. Folders are searched for images.",
    importingInto: (name: string) => `Adding to ${name}`,
    progress: (done: number, total: number) => `${done} / ${total}`,
    title: "Datasets",
    newDataset: "New Dataset",
    name: "Dataset name",
    create: "Create",
    rename: "Rename",
    save: "Save",
    cancel: "Cancel",
    imageCount: (n: number) => (n === 1 ? "1 image" : `${n} images`),
    empty: "Create a dataset to start.",
    importImages: "Import Images…",
    loadingImages: "Loading images",
    search: "Search file names",
    hideSelected: (n: number) => `Hide ${n} Selected`,
    noImages: "No images yet. Import images or drop them here.",
    noMatches: "No file names match.",
    dropHere: "Drop to import into this dataset",
    dropNeedsDataset: "Create a dataset before dropping images.",
    importing: (done: number, total: number) =>
      `Importing ${done} of ${total}…`,
    stop: "Cancel",
    importDone: (n: number) => `Imported ${n}.`,
    importStopped: (n: number) => `Cancelled. Imported ${n}.`,
    skippedCount: (n: number) =>
      n === 1 ? "Skipped 1 file" : `Skipped ${n} files`,
    skipped: (n: number) => `Skipped ${n}:`,
    /** Keyed by `Reject` (src-tauri/src/domain/dataset/inspect.rs). */
    yolo: {
      open: "Import YOLO Dataset…",
      reading: "Reading the folder…",
      title: (folder: string) => `Import YOLO dataset “${folder}”`,
      problems: {
        NO_DATA_YAML:
          "This folder has no data.yaml. Choose the folder that holds data.yaml, images and labels.",
        BAD_DATA_YAML: "data.yaml has no class names that can be read.",
        NO_IMAGES: "No images were found in an images folder.",
      },
      pickAnother: "Choose Another Folder…",
      splitNote:
        "The folder's train/val split isn't kept: everything goes into this dataset. You choose the split when you make training data.",
      classesHeading: "Connect classes",
      boxes: (n: number) => (n === 1 ? "1 box" : `${n} boxes`),
      choose: "Choose…",
      newClass: (name: string) => `New class “${name}”`,
      images: (n: number) => (n === 1 ? "1 image" : `${n} images`),
      withBoxes: (n: number) => `With boxes: ${n}`,
      emptyLabels: (n: number) => `Empty label file → negative: ${n}`,
      missingLabels: (n: number, negative: boolean) =>
        `No label file → ${negative ? "negative" : "not labeled"}: ${n}`,
      unusableLabels: (n: number) =>
        `No usable box in the label file → not labeled: ${n}`,
      skippedLines: (n: number) => `Skipped label lines: ${n}`,
      otherShapes: (n: number) =>
        `Skipped lines with other shapes (polygons, keypoints): ${n}`,
      missingAsNegative: (n: number) =>
        `Also import the ${n === 1 ? "image" : `${n} images`} without a label file as negative`,
      import: (n: number) =>
        n === 1
          ? "Import 1 image"
          : `Import ${n.toLocaleString("en-US")} images`,
      cancel: "Cancel",
    },
    filter: {
      all: "All",
      labeled: "Labeled",
      labeledHint: "Every object in the image is drawn",
      none: "Not Labeled",
      negative: "Negative",
      negativeHint: "Marked as having nothing to find",
      allClasses: "All Classes",
      classes: (n: number) => (n === 1 ? "1 class" : `${n} classes`),
      result: (n: number) => (n === 1 ? "1 image" : `${n} images`),
      noResults: "No images match these filters.",
      clear: "Clear Filters",
    },
    openImage: "Open for Labeling",
    markNegative: "Mark as Negative",
    unmarkNegative: "Unmark Negative",
    hide: "Hide",
    negativeRefused: (n: number) =>
      n === 1
        ? "1 image has boxes, so it wasn't marked."
        : `${n} images have boxes, so they weren't marked.`,
    rejects: {
      UNSUPPORTED_FORMAT: "Not a JPEG, PNG, BMP or WebP image",
      TOO_SMALL: "Smaller than 10 pixels on a side",
      TOO_LARGE: "Larger than 89 megapixels",
      TRUNCATED_JPEG: "Incomplete JPEG",
      CMYK_JPEG: "CMYK JPEG",
      CORRUPT: "Damaged image",
      UNREADABLE: "Couldn't be read",
    },
  },
  labeling: {
    list: "List",
    positionShort: (i: number, n: number) =>
      `${i.toLocaleString()} / ${n.toLocaleString()}`,
    tools: "Tools",
    handTool: "Hand (H, Space)",
    zoomIn: "Zoom In (⌘+)",
    zoomOut: "Zoom Out (⌘−)",
    zoomLevel: "Zoom",
    fit: "Fit",
    fitHint: "Zoom to Fit (⌘0)",
    showInspector: "Show Inspector",
    hideInspector: "Hide Inspector",
    imageSize: (w: number, h: number) => `${w} × ${h} px`,
    hint: "Draw boxes · 1–9 picks the class",
    selectedBox: "Selected Box",
    boxClass: "Class",
    boxRect: "Position and size (px)",
    duplicate: "Duplicate",
    manageTitle: "Manage Classes",
    manageClasses: "Manage Classes…",
    classSummary: (dataset: string, n: number) =>
      `${dataset} · ${n === 1 ? "1 class" : `${n} classes`}`,
    classTable: (n: number) => (n === 1 ? "1 class" : `${n} classes`),
    colorColumn: "Color",
    nameColumn: "Name",
    countColumn: "Boxes",
    changeColor: (name: string) => `Change color of ${name}`,
    deleteClass: (name: string) => `Delete ${name}`,
    merge: "Merge…",
    mergeTitle: (name: string) => `Merge “${name}” into another class`,
    mergeTarget: "Merge into",
    mergeButton: "Merge",
    deleteTitle: (name: string) => `Delete the class “${name}”?`,
    classNote:
      "Renaming or recoloring doesn't affect models already trained. Keys 1–9 follow this order.",
    done: "Done",
    cannotOpenText:
      "This file couldn't be read from the workspace folder. Check that the external disk is connected and the file wasn't moved.",
    otherImages: "← → for other images",
    back: "Back to List",
    previous: "Previous Image",
    previousShort: "Previous",
    nextShort: "Next",
    next: "Next Image",
    nextUnlabeled: "Next Not Labeled",
    position: (i: number, n: number) => `${i} of ${n}`,
    selectTool: "Select (V)",
    boxTool: "Draw Box (B)",
    undo: "Undo",
    redo: "Redo",
    saved: "Saved",
    edited: "Edited",
    saving: "Saving…",
    saveFailed: "Couldn't save.",
    retry: "Try Again",
    reload: "Reload",
    cannotOpen: "This image can't be opened.",
    boxes: "Boxes in This Image",
    noBoxes:
      "No boxes. If there is nothing to find in this image, mark it as negative.",
    markNegative: "Mark as Negative",
    negative: "Negative",
    negativePanel: "Marked as having nothing to find.",
    unmark: "Unmark",
    drawUnmarks: "Drawing a box removes the mark.",
    negativeCleared: "Negative mark removed.",
    deleteBox: "Delete Box",
    classes: "Classes",
    newClass: "New class name",
    addClass: "Add Class",
    needClass: "Add a class to start drawing.",
    rename: "Rename",
    color: "Color",
    colorSlot: (n: number) => `Color ${n}`,
    delete: "Delete",
    mergeInto: "Merge into…",
    confirm: "Confirm",
    cancel: "Cancel",
    confirmDelete: (boxes: number, images: number) =>
      `${boxes === 1 ? "1 box is" : `${boxes.toLocaleString("en-US")} boxes are`} deleted with it (${images === 1 ? "1 image" : `${images.toLocaleString("en-US")} images`}).`,
    deleteWithBoxes: (n: number) =>
      n === 0
        ? "Delete"
        : n === 1
          ? "Delete with 1 box"
          : `Delete with ${n.toLocaleString("en-US")} boxes`,
    confirmMerge: (from: string, into: string, n: number) =>
      `Merge “${from}” into “${into}”? ${n === 1 ? "1 image changes" : `${n} images change`}.`,
    imageCount: (n: number) => `${n}`,
  },
  /** Keyed by `AppError.code` (src-tauri/src/shared/error.rs). */
  install: {
    cancel: "Cancel",
    title: "Setup",
    nav: "Setup",
    needed: (n: number) => `${n} needed`,
    cardCount: (n: number) => (n === 1 ? "1 component" : `${n} components`),
    intro:
      "Download only what you need. Importing images and YOLO datasets and labeling work without setup.",
    engine: "Training engine",
    engineDesc:
      "Python · PyTorch · Ultralytics. Needed for importing videos (frame extraction), making training data (tiles), training, scoring and test inference.",
    download: "Download",
    cpuDownload: "Download CPU build",
    remove: "Remove",
    removeNamed: (name: string) => `Remove ${name}`,
    retry: "Try again",
    resume: "Resume",
    update: "Update",
    installed: "Installed",
    received: "Downloaded",
    failed: "Download failed",
    noSpace: (need: string) => `Not enough space · ${need} needed`,
    updateNeededChip: "Update needed",
    installing: "Installing…",
    used: (size: string) => `${size} used`,
    downloadSize: (size: string) => `About ${size} to download`,
    updateSize: (download: string, used: string) =>
      `${download} to download · ${used} used now`,
    progress: (done: string, total: string) => `${done} of ${total}`,
    resumeNote: (done: string, total: string) =>
      `Resumes from where it stopped (${done} of ${total}).`,
    fitsMac: "Build for this Mac",
    fitsPc: "Build for this PC",
    installedTag: "(installed)",
    copyStatus: "Copy engine status",
    copied: "Engine status copied",
    oldMacos: "Needs macOS 15 or later.",
    oldMacosNote:
      "The training engine needs macOS 15 or later to use the GPU (MPS). Update macOS, then open the app again. Importing images and labeling work now.",
    oldGpu: "This GPU can't train, so training runs on the CPU.",
    oldGpuNote: (gpu: string) =>
      `${gpu} is older than the GPUs the training engine supports. Training and inference all work on the CPU, only much slower.`,
    oldDriver: "The NVIDIA driver is too old (580 or later needed).",
    oldDriverNote:
      "Update the driver and reopen the app to get the GPU build. To start now, download the CPU build (you can switch to the GPU build later).",
    weights: "Pretrained weights",
    weightsDesc:
      "Downloaded per model size. You can also get them when you start training.",
    weightsSource: "Sources and checksums are built into the app",
    weightSize: {
      n: "· smallest · fastest",
      s: "· small",
      m: "· medium",
      l: "· large",
      x: "· largest · slowest",
    } as Record<string, string>,
    foot: "Components live in the app data folder. App updates don't download them again. Needs an internet connection.",
    switchTitle: "You can switch to the GPU build",
    switchNote:
      "A new NVIDIA driver is installed. The engine is the CPU build now.",
    switchAction: "Switch to GPU build",
    switchAsk: "Switch the training engine to the GPU build?",
    switchBody:
      "PyTorch is downloaded again, and training is unavailable until it finishes. The CPU build is removed after the switch.",
    later: "Later",
    switchConfirm: "Download and switch",
    missingTitle: "The training engine is needed",
    missingTrain:
      "Training needs the training engine (Python · PyTorch · Ultralytics). You can keep working while it downloads.",
    missingData:
      "Making training data (split · tiles) needs the training engine (Python · PyTorch · Ultralytics). You can keep working while it downloads.",
    toInstall: "Go to Setup",
    close: "Close",
    updateTitle: "The training engine needs an update",
    updateNote:
      "The app was updated and its engine version changed. Training and inference are unavailable until you update.",
    updateCancelNote:
      "Canceling the update also removes the current engine. Training and inference are unavailable until you download it again.",
    doneEngine: "Training engine installed",
    doneComponent: (name: string) => `${name} downloaded`,
  },
  trainingSets: {
    tabs: { images: "Images", sets: "Training Data" },
    tabsLabel: "Dataset views",
    title: "Training Data",
    count: (n: number, size: string) => `${n} · files ${size}`,
    newSet: "New Training Data",
    emptyTitle: "No training data yet",
    emptyText:
      "Training data is made from the dataset's current labels. It can't be edited after; fix things in the dataset.",
    cols: {
      name: "Name",
      images: "Images",
      split: "train / val",
      tiles: "Tiles",
      files: "Files",
      state: "Status",
    },
    tileValue: (size: number, stride: number) => `${size} · stride ${stride}`,
    none: "None",
    filesDeleted: "Files deleted",
    filesFailed: "Not built",
    rebuild: "Build Again",
    menu: (name: string) => `${name} menu`,
    chip: {
      new: "Just made",
      building: "Building…",
      failed: "Couldn't build",
      changed: (n: number) =>
        n > 0 ? `Dataset changed · ${n} images relabeled` : "Dataset changed",
      runs: (n: number) => `Used in ${n} ${n === 1 ? "training" : "trainings"}`,
      missing: (n: number) => `${n} originals missing · can't rebuild`,
    },
    foot1:
      '"Dataset changed" means labels or images changed after this was made. The training data stays as it was; make a new one to train on the new labels.',
    foot2:
      '"Delete Files Only" frees disk space. The record stays and the files can be built again. Files in use by a running training can\'t be deleted.',
    open: "Open",
    deleteFiles: "Delete Files Only…",
    deleteSet: "Delete…",
    deleteFilesTitle: (name: string) => `Delete only the files of ${name}?`,
    deleteFilesText: (size: string) =>
      `This deletes the tile PNGs and YOLO folder (${size}). The record (split, tile settings, class numbers) stays, and the same files can be built again.`,
    deleteFilesConfirm: (size: string) => `Delete ${size}`,
    deleteSetTitle: (name: string) => `Delete ${name}?`,
    deleteSetText:
      "This deletes the record and the files. The dataset isn't touched.",
    deleteSetConfirm: "Delete",
    cancel: "Cancel",
    // S08
    sheetTitle: "New Training Data",
    sheetDesc: (dataset: string) =>
      `Made from the current labels of ${dataset}. It doesn't change after.`,
    name: "Name",
    valPct: "val ratio",
    seed: "Seed",
    seedHint: "Same seed, same result",
    tile: "Cut into tiles",
    off: "Off",
    on: "On",
    tileSize: "px size",
    tileStride: "px stride",
    advanced: "Advanced",
    advancedSame: "Suggested values",
    advancedChanged: (n: number) => `${n} changed`,
    advancedReset: "Restore Suggested Values",
    keepPct: "Cut box keep ratio",
    keepPctDesc:
      "A box cut by a tile edge is kept when at least this share of its area is inside the tile. 100% keeps only whole boxes.",
    emptyTiles: "Empty tiles",
    emptyTilesDesc: "Tiles without boxes. val always uses all of them.",
    emptyAll: "Use all",
    emptySome: "Use some",
    emptyTarget: "train background target",
    emptyTargetDesc: "Picks empty tiles so train has about this share of them.",
    bgWarn: "Background notice above",
    bgWarnDesc:
      "Tells you when images (tiles) without boxes go over this share. It doesn't block creating.",
    tileOnly: "Used only when cutting tiles.",
    range: (lo: number, hi: number, rec: number) =>
      `${lo}–${hi}% · suggested ${rec}%`,
    recommendedAll: "Suggested: use all",
    estImages: (n: number) => `${n.toLocaleString()} images`,
    estImagesSub: (labeled: number, negative: number) =>
      `to include (labeled ${labeled.toLocaleString()} · negative ${negative.toLocaleString()})`,
    unlabeledNote: (n: number) =>
      `${n.toLocaleString()} unlabeled images are left out. If an image has nothing to find, mark it negative in the dataset.`,
    completeNote:
      'Draw every object of this dataset\'s classes in an image. A missed object is learned as "not there".',
    problems: {
      name: "Enter a name.",
      valPct: "Use 1–50.",
      seed: "Use a whole number of 0 or more.",
      tileSize: "Use a multiple of 32 from 320 to 1280.",
      tileStride: "Use 1 up to the tile size.",
      keepPct: "Use 5–100 in steps of 5.",
      emptyTargetPct: "Use 5–50 in steps of 5.",
      bgWarnPct: "Use 10–90 in steps of 5.",
    },
    create: "Create",
    // S08b
    making: (name: string) => `Making ${name}`,
    failedTitle: (name: string) => `Couldn't make ${name}`,
    stepSnapshot: "Snapshot kept",
    stepSplit: (train: number, val: number) =>
      `train / val split · ${train.toLocaleString()} / ${val.toLocaleString()}`,
    stepFiles: "Writing the YOLO folder",
    stepTiles: "Cutting tiles",
    stepStopped: "Stopped",
    toList: "Training Data List",
    retry: "Try Again",
    copyTitle: "Copy the originals?",
    copyText: (needed: string, free: string) =>
      `Originals can't be linked on this disk, so they must be copied: about ${needed} needed, ${free} free.`,
    copyConfirm: "Copy and Make",
    // S09
    back: "List",
    readOnly: "View only",
    fixInDataset: "Fix in Dataset",
    classCol: "Class",
    valShare: "val share",
    negatives: "Negative (images)",
    boxesVsBackground: "With boxes / background",
    trainBg: "train background",
    valBg: "val background",
    originals: "Original images",
    tilesRow: "Tiles",
    warn: {
      noTrainBoxes: "train has no boxes",
      noTrainBoxesText: "Training can't start. Label more images.",
      valEmpty: "val is empty",
      valEmptyText:
        "Scores can't be measured. Raise the val ratio or add images, then make a new one.",
      classMissingInVal: (name: string) => `"${name}" has no val boxes`,
      classMissingInValText:
        "Its score can't be trusted. Change the seed or val ratio and make a new one, or add more of these images.",
      noValNegatives:
        "val has no negative images, so false positives can't be measured on val. Mark more negatives or change the seed.",
      background: (split: string, pct: number, limit: number) =>
        `${split} background is ${pct}% (above ${limit}%). The model may learn to find nothing; consider more labeled images.`,
    },
    record: "Record",
    recSnapshot: "Snapshot",
    recImages: "Images",
    recImagesValue: (train: number, val: number, left: number) =>
      `train ${train} · val ${val}${left > 0 ? ` · ${left} unlabeled left out` : ""}`,
    recSplit: "Split",
    recSplitValue: (pct: number, seed: number) => `val ${pct}% · seed ${seed}`,
    recTiles: "Tiles",
    recTilesValue: (size: number, stride: number, n: number) =>
      `${size} · stride ${stride} · ${n.toLocaleString()}`,
    recClasses: "Class numbers",
    recFiles: "Files",
  },
  training: {
    tab: "Training",
    tabProgress: (pct: number) => `Training ${pct}%`,
    title: "Training History",
    count: (n: number) => `${n}`,
    start: "Start Training",
    emptyTitle: "No training yet",
    emptyText:
      "Pick training data and start training. Training needs the training engine.",
    noSets: "Make training data first, in the Training Data tab.",
    // S11
    sheetDesc:
      "Settings and the device are all recorded, so the same run can be repeated.",
    set: "Training data",
    setOption: (name: string, train: number, val: number) =>
      `${name} · train ${train} · val ${val}`,
    weights: "Start weights",
    pretrained: (name: string) => `${name} · pretrained`,
    notDownloaded: (name: string) => `${name} · download in Settings first`,
    myModel: (when: string, kind: string) => `My model · ${when} · ${kind}`,
    fromCheckpoint: (when: string, set: string, epoch: number) =>
      `Checkpoint · ${when} run · ${set} · epoch ${epoch}`,
    newFromModel: [
      "A new training starts from the chosen model's weights.",
      'Epochs count from 1 again. To continue a stopped training, click "Resume" in Training History. The chosen model stays as it is.',
    ],
    newFromCheckpoint: [
      "A new training starts from the checkpoint of a run that can't resume.",
      "Epochs count from 1 again, with the training engine installed now. The original run stays as it is.",
    ],
    epochs: "Epochs",
    imgsz: "Input size",
    batch: "Batch",
    batchAuto: "Auto",
    seed: "Seed",
    device: "Device",
    recommended: "Suggested values, not tuned for your data.",
    problems: {
      epochs: "Use 1 or more.",
      imgsz: "Use a multiple of 32 from 320 to 1280.",
      batch: "Use 1 or more, or Auto.",
      seed: "Use a whole number of 0 or more.",
    },
    cancel: "Cancel",
    warnValMixed: (n: number) =>
      `The start model saw ${n} of this val's images in training, so val scores may read higher than they are.`,
    warnImgsz: (imgsz: number, tile: number) =>
      `Input size ${imgsz} differs from the tile size ${tile}.`,
    // S12
    running: "Training",
    stop: "Stop",
    epochOf: (n: number, total: number) => `Epoch ${n} / ${total}`,
    starting: "Starting…",
    left: (min: number) => `About ${min} min left`,
    loss: "loss",
    lossHint: "Lower is better",
    map: "mAP",
    mapHint: "Higher is better · on val",
    chartLabel: (name: string, n: number) => `${name} graph, to epoch ${n}`,
    noEpochYet: "The graph appears after the first epoch.",
    lastEpoch: (n: number) => `Epoch ${n}`,
    keepsRunning:
      "Training keeps going on other screens; the tab shows the progress.",
    // H12
    stopTitle: "Stop training?",
    stopWithCheckpoint: (current: number, next: number) =>
      `Training stops at epoch ${current}. Results and the record so far are kept, and you can resume from epoch ${next} in Training History.`,
    stopNoCheckpoint:
      "The first epoch hasn't finished, so no results are kept and training can't be resumed.",
    keepTraining: "Keep Training",
    stopConfirm: "Stop",
    // S12b
    failedAt: (n: number) => `Training stopped at epoch ${n}`,
    failedBefore: "Training stopped before the first epoch",
    fail: {
      out_of_memory:
        "Not enough GPU memory. Lower the batch or pick a smaller model.",
      data_error: "The training data couldn't be read. Build its files again.",
      bad_start: "Training couldn't start. Check the settings and try again.",
      checkpoint_rejected:
        "The start weights didn't pass the safety check, so they can't be used.",
      update_needed: "The training engine needs an update. Open Settings.",
      internal: "Training stopped with an error.",
    },
    failKept: (n: number) =>
      `The record and results up to epoch ${n} are kept.`,
    viewRecord: "View Record",
    restartWith: "Change Settings and Start Again",
    // S13
    tabs: { overview: "Overview", scores: "Scores", graphs: "Graphs" },
    chip: {
      running: "Training",
      stopped: "Stopped",
      cut: "Interrupted",
      no_model: "No Model",
      cannot_resume: "Can't Resume",
      failed: "Failed",
    },
    mapVal: "mAP50 (val)",
    map95Val: "mAP50-95 (val)",
    took: "Time taken",
    tookValue: (min: number) =>
      min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`,
    bestAt: (n: number) => `Best at epoch ${n}`,
    record: "Record to run it again the same way",
    recSet: "Training data",
    recModel: "Model",
    recModelValue: (epochs: number, imgsz: number, batch: string) =>
      `${epochs} epochs · input ${imgsz} · batch ${batch}`,
    recWeights: "Start weights",
    recSeed: "Seed",
    recDevice: "Device",
    recEngine: "Engine version",
    recFiles: "Result files",
    recFilesNone: "None",
    resume: (n: number) => `Resume from Epoch ${n}`,
    again: "Train Again the Same Way",
    newFromWeights: "New Training from These Weights",
    toInference: "To Inference Test",
    banner: {
      cut: "Training was interrupted",
      cutText: (n: number) =>
        `The app closed or the task stopped unexpectedly. You can resume from epoch ${n}.`,
      cannot: "Can't resume",
      engineChanged:
        "The training engine changed. You can start a new training from these weights.",
      notResumable:
        "This checkpoint can't be used to continue training. You can start a new training from these weights.",
      rejected:
        "The checkpoint file didn't pass the safety check, so it can't be used.",
    },
    noModel: "No results were kept.",
    classCol: "Class",
    scoresAt: (n: number) => `Scores at epoch ${n}`,
    scoresNone: "No val scores yet.",
    metric: "Metric",
    value: "Value",
    deletedSet: "(deleted training data)",
  },
  quit: {
    title: "Stop training and quit?",
    withCheckpoint: (current: number, next: number) =>
      `Training stops at epoch ${current}. When you open the app again, you can resume from epoch ${next} in Training History.`,
    noCheckpoint:
      "The first epoch hasn't finished, so no results are kept and training can't be resumed.",
    confirm: "Stop and Quit",
    stopping: "Stopping…",
    cancel: "Keep Training",
  },
  errors: {
    INVALID_INPUT: "That value isn't allowed.",
    DB: "Couldn't save to the database.",
    IO: "Couldn't read or write a file.",
    SCHEMA_TOO_NEW:
      "This data was created by a newer version of the app. Please update the app.",
    NO_WORKSPACE: "Open a workspace folder first.",
    WORKSPACE_NOT_FOUND: "The workspace folder can't be found.",
    NOT_A_WORKSPACE:
      "Choose an empty folder or an existing VisionCraft workspace.",
    STALE_LABELS: "These labels changed elsewhere. Reload to see the latest.",
    JOB_BUSY: "Another task is running. Try again when it finishes.",
    NETWORK:
      "The download failed. Check your internet connection and try again.",
    CHECKSUM:
      "The downloaded file didn't match the original, so it was removed. Try again.",
    NO_SPACE:
      "There isn't enough disk space. Free up some space and try again.",
    DOWNLOADING: "This is already downloading.",
    ENGINE_INSTALL:
      "The training engine couldn't be installed. Check your internet connection and try again.",
    ENGINE_UNSUPPORTED: "The training engine needs macOS 15 or later.",
    ENGINE_MISSING:
      "The training engine isn't installed. Install it in Settings.",
    JOB_FAILED: "The task didn't finish. Try again.",
    SET_FILES_MISSING:
      "The training set files are missing. Build the training set again.",
    NO_TRAIN_BOXES: "There are no boxes in train, so training can't start.",
    WEIGHTS_MISSING: "The start weights file is missing.",
    TRAINING_SET_IN_USE:
      "A training or validation is using this training set, so its files can't be deleted or rebuilt.",
    TRAINING_SET_HAS_RUNS:
      "Training runs use this training set, so it can't be deleted. You can delete its files only.",
    RUN_NOT_RESUMABLE: "This training can't be resumed.",
    RESUME_VERSION_MISMATCH:
      "The training engine changed, so this training can't be resumed. Start a new training from these weights.",
    CLASS_MISMATCH:
      "The model and the training set have different numbers of classes, so it can't be validated.",
    UNKNOWN: "Something went wrong.",
    dismiss: "Dismiss",
  },
};

export type Dict = typeof en;
