import { leftParts } from "@/utils/notify";

/** Base dictionary. Every other locale is typed `Dict`, so a missing key fails `yarn typecheck`. */
export const en = {
  settings: {
    switchDesc: "A project uses one dataset. Pick the one to switch to.",
    switchCurrent: "In Use Now",
    switchHidden: "Hidden Data",
    switchToHidden: "Becomes hidden",
    switchStatus: "The current data is hidden, not deleted",
    switchFailTitle: "Couldn't switch the data",
    switchFailed: "Not switched",
    deleteHiddenGone: (
      images: number,
      labeled: number,
      videos: number,
      size: string,
    ) =>
      `${images.toLocaleString("en-US")} images (${labeled.toLocaleString("en-US")} labeled)` +
      (videos ? ` · ${videos} ${videos === 1 ? "video" : "videos"}` : "") +
      ` · ${size}`,
    deleteHiddenKeep: (sets: number, models: number) =>
      `${sets} training ${sets === 1 ? "set" : "sets"}` +
      (models ? ` and ${models} ${models === 1 ? "model" : "models"}` : "") +
      " made from this data (only the deleted images drop out)",
    deleteHiddenButton: (size: string) => `Delete ${size}`,
    removeEngineAsk: "Delete the Training Engine?",
    removeFfmpegAsk: "Delete FFmpeg?",
    removeEngineKeep:
      "Without it you can't train, auto-label or validate. You can get it again any time",
    removeFfmpegKeep:
      "Without it you can't add videos. You can get it again any time",
    removeEngineButton: "Delete Engine",
    removeFfmpegButton: "Delete FFmpeg",
    title: "Settings",
    licenses: "Open Source Licenses",
    tabs: {
      general: "General",
      project: "Project",
      device: "Device",
      components: "Components",
      updates: "Updates",
      about: "About",
    },
    theme: "Appearance",
    language: "Language",
    groupDisplay: "Display",
    groupStart: "Notifications and Startup",
    groupLocation: "Location",
    groupData: "Data",
    groupDelete: "Delete",
    defaultTag: "(default)",
    launchAtLogin: "Open VisionCraft at Login",
    notifyFinish: "Notify When Tasks Finish",
    notifyFinishHelp: "Sends an OS notification while the window is behind.",
    openLast: "Open the Last Project at Launch",
    system: "System",
    light: "Light",
    dark: "Dark",
    thisProject: "This Project",
    reveal: "Reveal in Finder",
    revealWin: "Show in Explorer",
    newLocation: "New Projects Location",
    noLocation: "Not set",
    change: "Change…",
    locationHelp:
      "Avoid sync folders (iCloud Drive, Dropbox) and network drives.",
    hiddenData: "Hidden Data",
    hiddenNone: "No other data in this folder.",
    hiddenSome: (n: number, name: string, images: number) =>
      n === 1
        ? `1 older set of data hidden in this folder (${name} · ${images} images).`
        : `${n} older sets of data hidden in this folder.`,
    switchData: "Switch Data…",
    deleteHidden: "Delete…",
    deleteHiddenTitle: (n: number) =>
      n === 1 ? "Delete the hidden data?" : `Delete ${n} sets of hidden data?`,
    deleteHiddenText: (
      images: number,
      labeled: number,
      videos: number,
      size: string,
    ) =>
      `${images.toLocaleString("en-US")} images (${labeled.toLocaleString("en-US")} with labels)` +
      (videos ? ` · ${videos} ${videos === 1 ? "video" : "videos"}` : "") +
      ` · ${size} will be deleted from the project folder. You can't undo this. The original files you picked when importing stay where they are.`,
    deleteHiddenKeeps: (sets: number, models: number) =>
      `The ${sets === 1 ? "training set" : `${sets} training sets`}` +
      (models ? ` and ${models === 1 ? "model" : `${models} models`}` : "") +
      " made from this data stay. Only the deleted images leave the training sets.",
    deleteHiddenConfirm: "Delete",
    switchTitle: "Switch Data",
    switchBody:
      "The project uses one set of data. The one you leave stays in the folder, hidden.",
    current: "(in use)",
    disk: "Disk Usage",
    diskImages: "Images",
    diskSets: "Training Sets",
    diskRuns: "Training records",
    device: "Training Device",
    deviceName: "Device",
    deviceHelp:
      "Start Training can also use the CPU. With an NVIDIA GPU, Components offers the switch to the CUDA build.",
    noEngine: "Without the Training Engine the device can't be read.",
    toComponents: "Components",
    oldMacos: "The training engine runs on macOS 15 or later.",
    cpuOnly: "This GPU can't be used, so training runs on the CPU.",
    installed: "Installed",
    needed: "Needed",
    get: "Get",
    remove: "Remove…",
    removeConfirm: "Remove",
    removeEngineTitle: "Training won't work after removing it",
    removeFfmpegTitle: "Videos can't be imported after removing it",
    startWeights: "Base Models",
    startWeightsHelp: "Click to download · downloaded models show in Models",
    cpuBuild: "CPU build",
    gpuBuild: "GPU build",
    macBuild: "Mac build",
    gpuAvailable: "The GPU can be used",
    switchGpu: "Switch to GPU Build…",
    switchGpuTitle: "Switch to the GPU build?",
    switchGpuBody: (size: string) =>
      `An NVIDIA driver (580 or later) was found. This downloads PyTorch for the GPU (${size}) and removes the CPU build when done. Training can't run while it downloads.`,
    switchGpuConfirm: (size: string) => `Switch · ${size}`,
    oldDriver: "Needs NVIDIA driver 580 or later · continuing on the CPU build",
    weightFailed: (name: string, why: string) => `${name} · ${why}`,
    checkNow: "Check for Updates",
    upToDate: "Up to date",
    checkedAt: (time: string) => `checked ${time}`,
    checkFailed: "Couldn't check. Check your internet connection.",
    readyText: (v: string) =>
      `VisionCraft ${v} is downloaded. It takes effect after a restart.`,
    nowVersion: (v: string) => `(now ${v})`,
    autoCheck: "Check for Updates Automatically",
    version: (v: string) => `Version ${v}`,
  },
  updates: {
    downloading: (p: number) => `Downloading ${p}%`,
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
  project: {
    imageCount: (n: number) =>
      `${n.toLocaleString()} ${n === 1 ? "image" : "images"}`,
    welcomeBody:
      "A project is one folder that holds images, labels and training records.",
    steps: ["Project", "Components", "Add Data"],
    stepsLabel: "Setup steps",
    newProject: "New Project…",
    openProject: "Open Project…",
    fromYolo: "Start from Labeled Data…",
    recent: "Recent",
    missing: (path: string) => `Folder not found · ${path}`,
    remove: "Remove",
    lastMissing: (name: string) =>
      `The ${name} folder can't be found. It may have been moved or deleted.`,
    locate: "Locate…",
    retry: "Look Again",
    pickerLabel: (name: string) => `Project: ${name}`,
    folderMissing: "Folder Not Found",
    clearRecent: "Clear Recent Projects",
    missingTitle: (name: string) => `The ${name} folder can't be found`,
    missingBody: (path: string) =>
      `It isn't at ${path}. If you moved it, choose where it is now.`,
    removeRecent: "Remove from Recent",
    menu: "Project menu",
    reveal: "Show in Finder",
    revealWin: "Show in Explorer",
    sheetTitle: "New Project",
    lead: "A project keeps its images, labels and training runs in one folder.",
    projectGroup: "Project",
    startWay: "Start with",
    createFailTitle: "Couldn't create the project",
    createFailed: "Not created",
    name: "Name",
    nameEmpty: "Enter a name",
    defaultName: "New Project",
    location: "Location",
    choose: "Choose…",
    willMake: "Makes this folder:",
    noLocation: "Choose a location",
    pickLocation: "Choose the folder to make the project in.",
    syncNote:
      "Avoid sync folders like iCloud Drive or Dropbox and network drives. The project database can break there.",
    startWith: "Start With",
    startEmpty: "Empty",
    startYolo: "Labeled Data",
    yoloHelp:
      "With Labeled Data, Import Labeled Data opens after the project is made.",
    cancel: "Cancel",
    create: "Create",
    pickLater: "To change it later: Settings › Project",
    pickTitle: (n: number) => `This folder has ${n} sets of data`,
    pickBody:
      "A project now uses one set of data. Choose the one to use. The others are hidden, not deleted.",
    pickRow: (date: string, images: number) =>
      `${date} · ${images.toLocaleString()} images`,
    use: "Use This",
    setupTitle: "Get what training needs",
    setupBody:
      "Get them all at once or one by one. You can also get them later in Settings › Components.",
    setupList: "Components to get",
    engineMeta: (size: string) =>
      `PyTorch · Ultralytics${size && ` · ${size}`}`,
    ffmpegMeta: (size: string) =>
      `Needed for video import and inference · ${size}`,
    weightsName: "Start Weights",
    weightsMeta: (name: string, size: string) =>
      `${name}${size && ` · ${size}`} · the rest in Settings › Components`,
    getAll: "Get All Needed",
    skip: "Skip for Now",
    firstTitle: "Add your first data",
    firstBody:
      "Pull frames from a video, or add photos or data you already labeled. You can also drop files on the window.",
    emptyTitle: "No images",
    emptyBody:
      "Add videos, photos or data you already labeled. You can also drop files on the window.",
    importVideo: "Import Video…",
    importImages: "Import Images…",
    importLabeled: "Import Labeled Data…",
  },
  images: {
    deleteGone: (n: number, labeled: number) =>
      n === 1
        ? labeled
          ? "The image file and its labels in the workspace"
          : "The image file in the workspace"
        : labeled
          ? `${n.toLocaleString("en-US")} images in the workspace and their labels (on ${labeled.toLocaleString("en-US")})`
          : `${n.toLocaleString("en-US")} images in the workspace`,
    deleteGoneSets: "They also drop out of the training data",
    deleteKeep: "The original files you picked when adding them",
    title: "Images",
    tools: "Image filters",
    chips: {
      all: "All",
      objects: "Objects",
      empty: "Empty",
      reviewed: "Reviewed",
      nr: "Not Reviewed",
    },
    chipHints: {
      all: "",
      objects: "Reviewed, with boxes",
      empty: "Reviewed, no boxes",
      reviewed: "Checked by a person (Objects + Empty)",
      nr: "Not checked by a person yet",
    },
    source: (v: string) => `Source: ${v}`,
    all: "All",
    sourceFiles: "Added Images",
    sourceYolo: (name: string) => `Labeled data: ${name}`,
    klass: (v: string) => `Class: ${v}`,
    classes: (n: number) => `${n} classes`,
    sort: (v: string) => `Sort: ${v}`,
    search: "Search",
    boxes: (n: number) => (n === 1 ? "1 box" : `${n} boxes`),
    missing: "No file",
    import: "Import",
    importItems: {
      video: ["Video…", "Extract frames as images"],
      images: ["Images…", "Photo files and folders"],
      labeled: ["Labeled Data…", "Folder of images and .txt labels"],
      labeledMenu: "Labeled Data",
      labeledFolder: "Folder…",
      labeledZip: "Zip File…",
    },
    nrBanner: (n: number) =>
      `${n.toLocaleString("en-US")} Not Reviewed — double-click a photo or review from the first. Previous and Next stay in this filter.`,
    reviewFirst: "Review from First",
    allReviewedTitle: "Nothing left to review",
    allReviewedText:
      "Every image is Reviewed. New images and Auto-label results gather in Not Reviewed.",
    newSet: "New Training Set…",
    showAll: "Show All",
    noneTitle: (filter: string) => `No ${filter} images`,
    noneText: "Clear the filters to see every image.",
    clearFilters: "Clear Filters",
    selected: (n: number) => `${n.toLocaleString("en-US")} selected`,
    selectAllFiltered: (n: number) =>
      `Select All Filtered (${n.toLocaleString("en-US")})`,
    markReviewed: "Mark Reviewed",
    markNotReviewed: "Mark Not Reviewed",
    autolabel: "Auto-label…",
    autolabelSelected: "Auto-label Selected…",
    delete: "Delete…",
    deleteTitle: (n: number) =>
      n === 1 ? "Delete this image?" : `Delete ${n} images?`,
    deleteText: (n: number, labeled: number) =>
      (labeled === 0
        ? ""
        : n === 1
          ? "It has labels. "
          : `${labeled} of them have labels. `) +
      "Their files and labels in the project folder are deleted, and they leave every training set. This can't be undone. The original files you imported from stay where they are.",
    deleteConfirm: (n: number) => (n === 1 ? "Delete" : `Delete ${n}`),
    deleteBusy:
      "Images can't be deleted while a task runs (training, auto-labeling, importing, …). Try again when it finishes.",
    clearSelection: "Clear Selection",
    open: "Open",
    // D3-18: the side panel stays; what it shows follows the pick.
    panel: {
      data: "This Data",
      images: "Images",
      count: (n: number) => n.toLocaleString("en-US"),
      classCount: (n: number) => String(n),
      hint: "Click an image to see its details here.",
      picked: (n: number) => `${n.toLocaleString("en-US")} Selected`,
      pickedHint: "Actions are in the floating bar below.",
      hide: "Hide Inspector",
    },
    info: {
      source: "Source",
      classes: "Classes",
      size: "Size",
      imported: "Imported",
      frame: (time: string, n: number) =>
        `${time} · frame ${n.toLocaleString("en-US")}`,
    },
    banner: {
      files: "Importing Images",
      yolo: "Importing Labeled Data",
      count: (done: number, total: number) =>
        `${done.toLocaleString("en-US")} / ${total.toLocaleString("en-US")}`,
      cancel: "Cancel",
    },
    done: "Import finished",
    stopped: "Import cancelled",
    partialTitle: "Import partly finished",
    showList: "Show List",
    rejectsTitle: (n: number) =>
      `${n.toLocaleString("en-US")} ${n === 1 ? "File" : "Files"} Not Imported`,
    rejectsLead: "All other files came in.",
    copyList: "Copy List",
    closeList: "Close",
    rejectsCopied: "List copied",
    noOriginal: "Original missing",
    notImported: (n: number) =>
      `${n.toLocaleString("en-US")} couldn't be imported`,
    labeledText: (
      imported: number,
      replaced: number,
      attached: number,
      differ: number,
      same: number,
      newClasses: number,
    ) =>
      [
        `${imported.toLocaleString("en-US")} new images`,
        replaced > 0 &&
          `${replaced.toLocaleString("en-US")} with changed labels got a new revision`,
        attached > 0 && `labels added to ${attached.toLocaleString("en-US")}`,
        differ > 0 &&
          `${differ.toLocaleString("en-US")} with different labels left as they were`,
        same > 0 && `${same.toLocaleString("en-US")} the same, skipped`,
        newClasses === 1
          ? "1 new class"
          : `${newClasses.toLocaleString("en-US")} new classes`,
      ]
        .filter(Boolean)
        .join(" · "),
    partial: (n: number) =>
      n === 1 ? "1 file couldn't be read" : `${n} files couldn't be read`,
    doneText: (imported: number, skipped: number) =>
      `${imported.toLocaleString("en-US")} added` +
      (skipped > 0
        ? ` · ${skipped.toLocaleString("en-US")} same images skipped`
        : ""),
    showImages: "Show Images",
    showChanged: (n: number) => `Show Changed (${n.toLocaleString("en-US")})`,
    changedChip: "Changed",
    changedClear: "Show all images",
    sheet: {
      title: "Import Images",
      files: "Files",
      choose: "Choose…",
      found: (n: number) =>
        `${n.toLocaleString("en-US")} files · subfolders included`,
      picked: (name: string, n: number) =>
        n > 1 ? `${name} and ${n - 1} more` : name,
      est: (total: number, add: number, skip: number) =>
        `Of ${total.toLocaleString("en-US")}, ${add.toLocaleString("en-US")} new images` +
        (skip > 0
          ? `; ${skip.toLocaleString("en-US")} already here are skipped.`
          : "."),
      estNote: "All come in as Not Reviewed.",
      lead: "The picked images come in as Not Reviewed.",
      into: "What Comes In",
      newRow: "New images",
      skipRow: "Already here",
      skipped: (n: number) => `${n.toLocaleString("en-US")} images · skipped`,
      newCount: (n: number) => `${n.toLocaleString("en-US")} new images`,
      whereRow: "Goes to",
      notReviewed: "Not Reviewed",
      noneNew: "No new images",
      count: (n: number) => `${n.toLocaleString("en-US")} images`,
      cancel: "Cancel",
      import: "Add",
    },
  },
  datasets: {
    datasetCount: (n: number) => (n === 1 ? "1 dataset" : `${n} datasets`),
    workspaceMenu: "Workspace menu",
    changeWorkspace: "Change Workspace Folder…",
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
    importAgain: (existing: number, duplicates: number) =>
      "Not imported again: " +
      [
        existing > 0 && `${existing} already here`,
        duplicates > 0 && `${duplicates} duplicates in the folder`,
      ]
        .filter(Boolean)
        .join(", ") +
      ".",
    importLabels: (attached: number, replaced: number, differ: number) =>
      [
        attached > 0 && `Labels added: ${attached}`,
        replaced > 0 && `Labels replaced: ${replaced}`,
        differ > 0 && `Different labels kept: ${differ}`,
      ]
        .filter(Boolean)
        .join(", "),
    /** Keyed by `Reject` (src-tauri/src/domain/dataset/inspect.rs). */
    yolo: {
      open: "Import Labeled Data…",
      sheetTitle: "Import Labeled Data",
      badTitle: "This Folder Can't Be Imported",
      lead: "Brings in the images and labels of a YOLO folder or Zip.",
      footerReviewed: (n: number) =>
        `${n.toLocaleString("en-US")} images · as reviewed`,
      source: "Source",
      change: "Change…",
      labelsGroup: "Labels",
      newCount: "New classes",
      count: (n: number) => `${n}`,
      newImagesRow: "New images",
      existingRow: "Already here",
      sameRow: "Same labels",
      attachRow: "Labels added to unlabeled",
      differRow: "Different labels",
      folder: "Folder or Zip",
      chooseFolder: "Folder…",
      chooseZip: "Zip File…",
      noNamesInfo: (images: number, files: number) =>
        `${images.toLocaleString("en-US")} images · ${files.toLocaleString("en-US")} label files · no data.yaml`,
      namesHelp:
        "data.yaml is missing or can't be read. Type the class names (in the label files' number order).",
      ignore: "Ignore",
      rowIgnored: ".txt with ignored classes only",
      folderInfo: (images: number, files: number, classes: number) =>
        `${images.toLocaleString("en-US")} images · ${files.toLocaleString("en-US")} label files · ${classes.toLocaleString("en-US")} classes`,
      colId: "ID",
      colName: "Name",
      colTarget: "→ This project",
      newBadge: "New",
      review: "Review",
      reviewedSwitch: "Import as reviewed",
      colFile: "Label file",
      colTo: "Goes to",
      colCount: "Images",
      rowBoxes: ".txt with boxes",
      rowEmpty: "Empty .txt",
      rowMissing: "No label file",
      footer: (n: number) => `${n.toLocaleString("en-US")} images`,
      importButton: "Import",
      reading: "Reading the folder…",
      title: (folder: string) => `Import labeled data “${folder}”`,
      problems: {
        NO_DATA_YAML:
          "No class names were found in this folder. Choose a folder with data.yaml or classes.txt.",
        BAD_CLASSES_TXT:
          "classes.txt has no class names that can be read. Write one name per line, with no blank lines.",
        BAD_DATA_YAML: "data.yaml has no class names that can be read.",
        NO_IMAGES: "No images were found in this folder.",
        BAD_ZIP:
          "This zip can't be opened. It is damaged or compressed in a way the app can't read.",
      },
      fromFolder: "New from Labeled Data…",
      datasetName: "Dataset name",
      againstHeading: "Compared with this dataset",
      newImages: (n: number) => `New images: ${n}`,
      existing: (n: number) => `Already here: ${n}`,
      sameLabels: (n: number) => `Same labels: ${n}`,
      attachLabels: (n: number) => `Labels added to unlabeled images: ${n}`,
      differLabels: (n: number) => `Different labels: ${n}`,
      duplicates: (n: number) =>
        `Duplicates in the folder: ${n} (only the first is imported)`,
      replaceLabels: (n: number) =>
        `Replace the labels of ${n} with the imported ones`,
      countsMayChange: "You changed the connections, so the counts may differ.",
      pickAnother: "Choose Another…",
      splitNote:
        "The folder's train/val split isn't used. Images from both train and val come into this project as one set of data.",
      classesHeading: "Connect classes",
      chooseError: "Choose which class in this project these go into",
      allIgnored: "Import at least one class",
      nameEmpty: "Enter a name",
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
      reviewed: "Take as reviewed data",
      reviewedHint:
        "Keep this on for labels people made. Off, they come in unreviewed and need another look.",
      missingAsNegative: (n: number) =>
        `Also import the ${n === 1 ? "image" : `${n} images`} without a label file as negative`,
      import: (n: number) =>
        n === 1
          ? "Import 1 image"
          : `Import ${n.toLocaleString("en-US")} images`,
      cancel: "Cancel",
    },
    sort: {
      label: "Sort",
      imported: "Import order",
      newest: "Newest first",
      name: "Name",
      boxes: "Most boxes",
    },
    select: {
      count: (n: number) => `${n.toLocaleString("en-US")} selected`,
      allFiltered: (n: number) =>
        `Select all filtered (${n.toLocaleString("en-US")})`,
      shown: (n: number) => `${n.toLocaleString("en-US")} images`,
      filtered: (n: number) => `${n.toLocaleString("en-US")} filtered`,
      selectAll: "Select All",
      hint: "Click to select · Shift for a range · ⌘ for one more · Drag for many",
      clear: "Deselect (Esc)",
    },
    review: {
      reviewed: "Reviewed",
      unreviewed: "Unreviewed",
      markReviewed: "Mark Reviewed",
      markUnreviewed: "Mark Unreviewed",
      markedReviewed: (n: number) =>
        `Marked ${n.toLocaleString("en-US")} reviewed`,
      markedUnreviewed: (n: number) =>
        `Marked ${n.toLocaleString("en-US")} unreviewed`,
      skippedUnlabeled: (n: number) =>
        `Left ${n.toLocaleString("en-US")} without labels as they were.`,
    },
    source: {
      label: "Source",
      video: (name: string, time: string, frame: number) =>
        `${name} · ${time} · frame ${frame}`,
      yolo: (name: string) => `Labeled data ${name}`,
      files: "Added directly",
    },
    info: {
      review: "Review",
      unreviewedHuman: "Unreviewed (human labels)",
      unreviewedAuto: "Unreviewed (auto-labeled)",
      size: "Size",
      boxes: "Boxes",
      selected: (n: number) => `${n.toLocaleString("en-US")} selected`,
      selectHint:
        "Shift selects a range, ⌘ adds one at a time, and dragging over empty space selects many.",
      thisDataset: "This dataset",
      unreviewedCard: (n: number) => `${n.toLocaleString("en-US")} unreviewed`,
      unreviewedCardText:
        "Auto-labeled images go into training data after review.",
      startReview: "Start Review",
    },
    noUnreviewed:
      "No unreviewed images. After auto-labeling, the results come in here as unreviewed.",
    filter: {
      unreviewed: "Unreviewed",
      unreviewedHint: "Has labels nobody has reviewed yet",
      reviewed: "Reviewed",
      reviewedHint: "Every object is drawn and a person checked it",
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
    negativeRefused: (n: number) =>
      n === 1
        ? "1 image has boxes, so it wasn't marked."
        : `${n} images have boxes, so they weren't marked.`,
    rejects: {
      UNSUPPORTED_FORMAT: "Not a JPEG, PNG, BMP or WebP image",
      TOO_SMALL: "Smaller than 10 pixels on a side",
      TOO_LARGE: "Larger than 89 megapixels",
      FILE_TOO_BIG: "Larger than 64 MB",
      TRUNCATED_JPEG: "Incomplete JPEG",
      CMYK_JPEG: "CMYK JPEG",
      CORRUPT: "Damaged image",
      UNREADABLE: "Couldn't be read",
    },
  },
  labeling: {
    // UI-21~23 image detail.
    detail: {
      back: "Images",
      filter: (name: string) => `Filter: ${name}`,
      labels: "Labels",
      boxCount: (n: number) =>
        `${n.toLocaleString("en-US")} ${n === 1 ? "box" : "boxes"}`,
      notChecked: "Not checked",
      edited: "Edited",
      addBox: "Box",
      drawHint: "Drag over the photo to draw",
      keys: [
        ["V B H", "Select · Box · Hand"],
        ["Space", "Hand while held"],
        ["← →", "Previous · Next"],
        ["1–9", "Class"],
        ["⌫", "Delete Box"],
        ["⌘D", "Duplicate Box"],
        ["⌘Z ⇧⌘Z", "Undo · Redo"],
        ["⌘0 ⌘+ ⌘−", "Fit · Zoom In · Zoom Out"],
      ] as [string, string][],
      noBoxes: "No boxes. If there is an object, draw it with B.",
      needClass: "Make a class to draw boxes",
      cannotEdit:
        "The image won't open, so its labels can't be shown or edited.",
      newClass: "New Class…",
      review: "Review",
      auto: "Auto-label",
      dashedText:
        "Dashed boxes are not checked yet. Fix them or leave them, then mark it Reviewed.",
      emptyText:
        "If there really is no object, mark it Reviewed as it is. It counts as Empty.",
      reviewedText: "Changes keep it Reviewed and save as a new revision.",
      markReviewed: "Mark Reviewed and Next",
      markNotReviewed: "Mark Not Reviewed",
      classLabel: "Class",
      noMatch: (name: string) => `No class matches “${name}”.`,
      create: (name: string) => `Create “${name}”`,
      exists: (name: string) => `This class already exists. ↵ picks ${name}.`,
      first: "This is the first class. Type a name and press ↵",
      strip: (name: string, n: number) =>
        `${name} · ${n.toLocaleString("en-US")}`,
      more: (n: number) => `+${n.toLocaleString("en-US")}`,
      loading: "Reading the photo…",
    },
    review: {
      unreviewedText: (n: number) =>
        `${n.toLocaleString("en-US")} boxes are not reviewed. Draw what is missing, fix or delete what is wrong, then mark it reviewed.`,
      reviewAndNext: "Mark Reviewed and Next",
      reviewedText: "Changes save right away and it stays reviewed.",
      revert: "Mark Unreviewed",
      noneText:
        "Drag over the photo to draw a box. Drawing saves it as reviewed.",
      done: "Reviewed",
      remaining: (n: number) => `${n.toLocaleString("en-US")} unreviewed left`,
      allDone: "Every unreviewed image is reviewed",
      allDoneText: "You can make training data now.",
      shortcut: "Mark reviewed and go to the next unreviewed",
    },
    list: "List",
    positionShort: (i: number, n: number) =>
      `${i.toLocaleString()} / ${n.toLocaleString()}`,
    tools: "Tools",
    handTool: "Hand (H, Space)",
    zoomIn: "Zoom In",
    zoomOut: "Zoom Out",
    zoomLevel: "Zoom",
    fit: "Fit",
    fitHint: "Zoom to Fit",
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
    boxToolNeedsClass: "Draw Box — Create a class first",
    undo: "Undo",
    redo: "Redo",
    saved: "Saved",
    edited: "Edited",
    saving: "Saving…",
    saveFailed: "Couldn't save.",
    saveFailedKept: "Couldn't save. Your changes are still in this window.",
    deleteImage: "Delete Image…",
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
  exporting: {
    open: "Export…",
    openSelected: "Export Selected…",
    title: "Export",
    lead: "Exports labels in YOLO format.",
    imagesGroup: "Images to Export",
    file: "File",
    n: (n: number) => `${n.toLocaleString("en-US")} images`,
    selectedNone: "Select images on the Images screen to use this",
    setOption: (name: string, n: number) =>
      `${name} · ${n.toLocaleString("en-US")} images`,
    treeLead: "This is what gets written, in YOLO format",
    labelFiles: (n: number) => `${n.toLocaleString("en-US")} box files`,
    classCount: (n: number) => (n === 1 ? "1 class" : `${n} classes`),
    what: "What",
    how: "How",
    writingShort: "Writing",
    images: "Images",
    reviewed: "Reviewed images",
    selected: "Selected images",
    set: "Training Set",
    noSets: "No training sets yet",
    classes: "Classes",
    classesHelp: "Only boxes of classes that are on go in",
    noClass: "Turn on at least one class",
    format: "Format",
    zip: "Zip file",
    folder: "Folder",
    split: "Export train / val apart",
    splitHelp: "Folders follow the training set's split",
    count: (n: number, size: string) =>
      `${n.toLocaleString("en-US")} images · about ${size}`,
    countSplit: (train: number, val: number, size: string) =>
      `train ${train.toLocaleString("en-US")} · val ${val.toLocaleString("en-US")} images · about ${size}`,
    writing: (done: number, total: number) =>
      `Writing · ${done.toLocaleString("en-US")} / ${total.toLocaleString("en-US")} images`,
    noSpace: (size: string) => `Not enough disk space (${size} needed)`,
    cancel: "Cancel",
    export: "Export…",
    doneTitle: "Export finished",
    doneText: (n: number, name: string, size: string) =>
      `${n.toLocaleString("en-US")} images · ${name} (${size})`,
    revealMac: "Show in Finder",
    revealWin: "Show in Explorer",
  },
  classes: {
    deleteGone: (n: number) =>
      n > 0
        ? `The class and ${n.toLocaleString("en-US")} ${n === 1 ? "box" : "boxes"}`
        : "The class",
    deleteKeep: "The images",
    title: "Classes",
    table: (n: number) => `${n} classes`,
    newClass: "New Class",
    colClass: "Class",
    colBoxes: "Boxes",
    colImages: "Images",
    rename: "Rename",
    merge: "Merge…",
    delete: "Delete…",
    nameLabel: "Class name",
    nameTaken: "A class with this name exists. Enter another name.",
    add: "Add",
    cancel: "Cancel",
    hint: "Counts include Reviewed and Not Reviewed images. A new name applies to every label at once. New classes take colors in the order they were made.",
    emptyTitle: "No classes",
    emptyText:
      "Classes appear when you draw boxes in an image or import labeled data.",
    importLabeled: "Import Labeled Data…",
    training: "You can change classes after training ends.",
    showTraining: "Show Training",
    color: "Color",
    changeColor: (name: string) => `Change color of ${name}`,
    colorNote: "Models already trained are not affected.",
    mergeHead: (name: string) => `Merge ${name} into`,
    mergeTitle: (from: string, into: string) =>
      `Merge “${from}” into “${into}”?`,
    mergeText: (n: number, into: string) =>
      `${n.toLocaleString("en-US")} boxes become ${into}.`,
    mergeButton: "Merge Classes",
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteText: (n: number) =>
      `${n.toLocaleString("en-US")} boxes will be deleted.`,
    deleteButton: (n: number) =>
      n > 0 ? `Delete with ${n.toLocaleString("en-US")} boxes` : "Delete",
  },
  video: {
    desc: "Pulls frames out of a video and adds them as images.",
    method: "Extract",
    every: "Interval",
    perSecond: "Per Second",
    sourceFps: (fps: number) => `Source ${fps} fps`,
    rateBad: (max: number) => `Enter a value from 1 to ${max}`,
    result: "Result",
    resultCount: "Images to pull",
    rateHelpShort: "1 per second by default",
    similarHelp: "Drops nearly identical scenes to make fewer images",
    resultSimilar: "Skipping similar frames makes fewer",
    readingStatus: "Reading the file",
    rejectedStatus: "Can't open the file",
    needTitle: "Components Needed",
    getContinue: "Get and Continue",
    gettingStatus: "Getting…",
    fix: (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`),
    title: "Import Video",
    file: "File",
    choose: "Choose…",
    fileInfo: (clock: string, fps: number, w: number, h: number) =>
      `${clock} · ${Math.round(fps * 100) / 100} fps · ${w}×${h}`,
    reading: "Reading the video…",
    rejected:
      "Can't open this video. The file may be damaged or in an unsupported format.",
    range: "Range",
    rangeStart: "Start",
    rangeEnd: "End",
    rangeBad: "End must come after Start, within the video.",
    rate: "Per Second",
    fps: "fps",
    allFrames: "All Frames",
    rateHelp: "1 per second by default. All Frames is also available.",
    allWarn: (n: number, size: string) =>
      `Every frame is ${n.toLocaleString("en-US")} images and needs ${size} of disk.`,
    maxFrames: "Max Frames",
    noLimit: "No limit",
    maxHelp: "Leave empty for the whole range",
    maxBad: "Enter a whole number of 1 or more.",
    similar: "Skip Similar Frames",
    similarOff: "Off",
    similarLow: "Low",
    similarMid: "Medium",
    similarHigh: "High",
    estimate: "Images to extract:",
    estimateCount: (n: number, upTo: boolean) =>
      upTo ? `up to ${n.toLocaleString("en-US")}` : n.toLocaleString("en-US"),
    estimateSimilar: "Fewer when similar frames are skipped",
    estimateCapped: "The interval was widened to fit Max Frames.",
    footer: (n: number, size: string, similar: boolean) =>
      `About ${n.toLocaleString("en-US")} images · ${size}${similar ? " (fewer with similar frames skipped)" : ""}`,
    noSpace: (size: string, free: string) =>
      `Needs about ${size}, but only ${free} is free in the workspace.`,
    cancel: "Cancel",
    import: "Import",
    importing: "Importing Video",
    count: (done: number, total: number) =>
      `${done.toLocaleString("en-US")} / ${total.toLocaleString("en-US")} frames`,
    starting: "Starting…",
    stop: "Cancel",
    doneTitle: (name: string) => `Frames extracted · ${name}`,
    doneText: (n: number, skipped: number) =>
      skipped > 0
        ? `${n.toLocaleString("en-US")} images · ${skipped.toLocaleString("en-US")} similar skipped`
        : `${n.toLocaleString("en-US")} images`,
    stopped: "Video import cancelled. No frames were added.",
    failed: "Couldn't extract frames from the video. No frames were added.",
    needFfmpeg: (size: string) =>
      `FFmpeg (${size}) is needed to import videos.`,
    needBoth: "2 components are needed to import videos.",
    getFfmpeg: "Get FFmpeg",
    getBoth: "Get Both",
    needCaption:
      "Once downloaded, this sheet moves straight on to the options.",
    getFailed: "Couldn't download",
  },
  install: {
    openComponents: "Open Components",
    ffmpeg: "Video tool (ffmpeg)",
    ffmpegDesc:
      "Needed to import videos or test inference on a video (checking and converting videos for playback).",
    comingSoon: "Coming soon",
    cancel: "Cancel",
    title: "Setup",
    nav: "Setup",
    needed: (n: number) => `${n} needed`,
    cardCount: (n: number) => (n === 1 ? "1 component" : `${n} components`),
    intro:
      "Download only what you need. Importing images and labeled data and labeling work without setup.",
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
    left: (s: number) =>
      s < 60 ? `about ${s} s left` : `about ${Math.round(s / 60)} min left`,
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
    needWhat: "Training Engine · Python · PyTorch · Ultralytics",
    needSize: (size: string) =>
      size
        ? `${size} · you can keep working while it downloads`
        : "You can keep working while it downloads",
    viewComponents: "View Components…",
    missingLeadTrain: "Training runs on the Training Engine.",
    missingLeadData:
      "Making training data (splits and tiles) needs the Training Engine.",
    updateAsk: "Update the Training Engine?",
    updateWhy: "The app was updated and the engine version changed",
    updateBlocks: "Training and inference wait until it is updated",
    updateCancelShort: "Canceling the update also removes the current engine.",
    gpuFound: "Found an NVIDIA driver 580 or later",
    gpuGet: (size: string) =>
      size
        ? `Downloads the GPU PyTorch (${size}), then removes the CPU build`
        : "Downloads the GPU PyTorch, then removes the CPU build",
    gpuBlocks: "Training waits while it downloads",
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
    deleteSetGone: (size: string) => `The made image and label files, ${size}`,
    deleteSetKeep: "The original images and labels",
    deleteSetButton: "Delete Training Data",
    deleteFilesGone: (size: string) => `Tile PNGs and training files, ${size}`,
    deleteFilesKeep:
      "The record (split, tile settings, ID list) · the same files are made again when needed",
    deleteSetRunsKeep: (n: number) =>
      `${n} ${n === 1 ? "training run" : "training runs"} made from it (records, scores, weights) · the training data shows as "(deleted)"`,
    deleteSetRunsGone: (n: number) =>
      `${n} ${n === 1 ? "training run" : "training runs"} made from it (records, scores, weights, logs, charts)`,
    deleteSetWithRuns: (n: number) =>
      `Also delete the ${n} ${n === 1 ? "training run" : "training runs"} made from this data`,
    tileOverlapValue: (size: number, overlap: number, long = false) =>
      `${long ? "Tile " : ""}${size}px · overlap ${overlap}px`,
    detail: {
      startTraining: "Start Training",
      failedTitle: "Couldn't make it",
      failedText: "The files couldn't be written. Try making them again.",
      goneTitle: "The files aren't there",
      goneText:
        "They were deleted or not made yet. They're made again from the record.",
      tileOff: "Tile off",
      bgOff: "Background off",
      bg: (
        n: string,
        unit: string,
        picked: number,
        auto: boolean,
        tiled: boolean,
      ): string =>
        `Background ${n}${unit}` +
        (picked > 0 && auto
          ? tiled
            ? " (empty tiles of picked originals first, the rest auto)"
            : ` (${picked} picked, the rest auto)`
          : picked > 0
            ? ` (${picked} picked)`
            : " (auto)"),
      bgOf: (n: string, unit: string) => `Background ${n}${unit}`,
      boxes: "Boxes",
      boxUnit: "",
      originals: "Originals",
      toTiles: (reviewedOnly: boolean): string =>
        reviewedOnly ? "Reviewed images → tiles" : "Images → tiles",
      noVal: (name: string) => `${name}: no box in val`,
      trainings: (n: number) => `${n} ${n === 1 ? "training" : "trainings"}`,
      split: "train / val",
      kinds: { all: "All", objects: "Objects", background: "Background" },
      classFilter: "Class",
      classAll: "Class: All",
      noMatch: "No image matches this filter",
      pickHint: "Click an image to see its details here.",
      pickedGone: "The picked image isn’t in this list now.",
      hidePanel: "Hide Inspector",
      boxN: (n: number) => `${n} ${n === 1 ? "box" : "boxes"}`,
      tilesN: (n: number) => `${n} tiles`,
      image: "Image",
      asMade:
        "Labels as they were when it was made (later edits don't change it).",
      openOriginal: "Open Original",
      tile: "Tile",
      tileName: (name: string, idx: number) =>
        `${name} · t${String(idx + 1).padStart(2, "0")}`,
      tileWhere: (name: string, x: number, y: number): string =>
        `Where it sits in ${name} (bold).` +
        (x === y
          ? x
            ? ` Overlaps its neighbors by ${x}px`
            : ""
          : ` Overlaps its neighbors by ${x}px across, ${y}px down`),
    },
    built: "Training data made",
    buildFailed: (name: string) => `Couldn't make ${name}`,
    startTraining: "Start Training…",
    export: "Export…",
    duplicate: "Duplicate",
    deleted: "Deleted",
    deletedText: (name: string, size: string) => `${name} · ${size} freed.`,
    today: (time: string) => `Today ${time}`,
    noReviewedTitle: "Review images first",
    noReviewedText:
      "Training data is made from Reviewed images only. No image is Reviewed yet.",
    reviewImages: "Review Images",
    tilesN: (n: string) => `${n} tiles`,
    imagesN: (n: string) => `${n} images`,
    listHint:
      "Click a row to see what went in (images and boxes in train and val). Making training data never changes the original images or labels.",
    inUseTitle: "Can't delete",
    sheet: {
      title: "New Training Data",
      unchanged: "Original images and labels stay as they are.",
      name: "Name",
      data: "Data",
      allClasses: "All Classes",
      allWord: "All",
      dataHelp: (n: string, reviewedOnly: boolean) =>
        `${n} ${reviewedOnly ? "Reviewed " : ""}images with the chosen classes`,
      noClass: "Choose at least one class.",
      noImages: (reviewedOnly: boolean): string =>
        reviewedOnly
          ? "No Reviewed image has the chosen classes"
          : "No image has the chosen classes",
      split: "Split",
      trainShare: "Train share",
      splitHelp: "val is never trained on; it only measures the score.",
      tiling: "Tiling",
      tileHelp:
        "Cuts large photos into tiles to train on. Use it for many small objects.",
      tileExample: "Example: one 1920×1080px photo →",
      tileAxes: (x: number, y: number, n: number) =>
        `${x} across × ${y} down = ${n} tiles.`,
      tileEdge: "The last tile is pulled inward to fit the edge.",
      tileBad: (max: number) =>
        `Tile Size is a multiple of 32 from 320 to ${max}.`,
      fitOverlap: (px: number, n: number) =>
        `Overlap for ${n} tiles per 1920×1080: ${px}px`,
      overlapBad: (size: number) =>
        `Overlap is 0 to ${Math.floor(size / 2)} px (up to half the tile). More makes far too many tiles.`,
      tileCount: (images: string, tiles: string) =>
        `${images} images → ${tiles} tiles. Every number below counts tiles.`,
      bgHelp:
        "Adds photos with nothing to find, without boxes, so the model stops finding things that aren't there.",
      addBg: "Add Background",
      pick: "Pick…",
      pickedNone: "None picked",
      picked: (n: string, tile: boolean) =>
        tile ? `${n} picked (empty tiles of ${n} originals)` : `${n} picked`,
      autoFill: "Fill the rest automatically",
      // Korean names the unit here; English names it after the % (upToEnd).
      upTo: ((): string => "Up to") as (tile: boolean) => string,
      autoPct: "Background share",
      maxPctHelp: (tile: boolean, pct: string, n: string, unit: string) =>
        `${pct}% of training ${tile ? "tiles" : "images"}${n ? ` = up to ${n}${unit}` : ""}`,
      upToEnd: (tile: boolean): string =>
        tile ? "% of training tiles" : "% of training images",
      pickedPlusAuto: (picked: string, auto: string) =>
        `(${picked} picked + ${auto} auto)`,
      short: (n: string, unit: string) =>
        `Only ${n}${unit} candidates, so only ${n}${unit} go in`,
      autoHelp:
        "Auto: half photos with other objects only, half with nothing, spread over videos and times.",
      advanced: "Advanced",
      reviewedOnly: "Reviewed images only",
      withNotReviewed: "Not Reviewed included",
      summary: (train: string, val: string, total: string, unit: string) =>
        `train ${train} · val ${val} · total ${total}${unit}`,
      summaryBg: (n: string, unit: string) => `(with ${n}${unit} Background)`,
      valShortOne:
        "val is empty: there is only one group to split (one image or one very short video). Add more images.",
      valShortBig: (groups: string) =>
        `val is short: its ${groups} groups (an original's tiles, a video span) are so big that one more would put over half in val. Add more images.`,
      summaryDropped: (n: string, unit: string) =>
        `· ${n}${unit} left out at video span edges`,
      imagesUnit: "",
      tilesUnit: " tiles",
      waitEngine: "Makes it once the engine is in",
      waitEngineOf: (done: string, total: string) =>
        `Makes it once the engine is in · ${done} / ${total}`,
      engineTitle: "Training Engine needed",
      engineText: (size: string) =>
        `Tiles are cut with the training engine. It's made as soon as the engine is in${size ? ` (${size})` : ""}.`,
      viewComponents: "View Components",
      getNow: (size: string) => (size ? `Get Now · ${size}` : "Get Now"),
      desc: "Bundles the chosen classes' Reviewed images for training.",
      stepsLabel: "Steps",
      steps: ["Name and Data", "Split", "Tiles", "Background", "Review"],
      classes: "Classes",
      splitGroup: "train / val Split",
      ratio: "Ratio",
      ratioHelp: "Steps of 5%, 50–95%",
      tileOn: "Cut into Tiles",
      result: "Result",
      tiles: "Tiles",
      tilesValue: (n: string) => n,
      pickRow: "Pick by Hand",
      pickBtn: "Pick…",
      seedHelp: "The same value gives the same split",
      make: "What You Get",
      images: "Images",
      off: "Off",
      tileKv: (size: number, overlap: number) =>
        `${size}px · overlap ${overlap}px`,
      bgKv: (picked: string, auto: string) => `${picked} + ${auto} auto`,
      next: "Next",
      back: "Back",
      engineNeed: (size: string) =>
        size
          ? `The Training Engine is needed (${size})`
          : "The Training Engine is needed",
      engineBand:
        "Tiles are cut by the Training Engine. You can keep choosing in other steps while it downloads, and make the data once it is in.",
      engineGetting: (done: string, total: string) =>
        done && total ? `Downloading · ${done} / ${total}` : "Downloading…",
      engineFirst: "You can make it once the engine is in",
      valShortShort: "val is too small",
      fix: (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`),
    },
    pick: {
      title: "Pick Background",
      sub: (n: string) =>
        `${n} Reviewed images without the chosen classes. Checked images go in as Background; their labels stay.`,
      all: "All",
      empty: "Empty",
      other: "Other Classes",
      checked: "Checked",
      past: "Bring a Past List",
      pastHead:
        "Hand-picked lists of past training data (only this time's candidates are added)",
      pastNone: "none picked",
      pastCount: (n: string) => `${n} picked`,
      count: (n: string) => `${n} picked`,
      fill: (n: string) =>
        `with "Fill the rest automatically" on, ${n} more are filled in`,
      reset: "Reset",
      done: "Done Picking",
      backTo: "Back to Background",
      emptyLabel: "Empty",
      noneTitle: "No Reviewed image is without the chosen classes",
      noneText: (names: string) =>
        `The chosen classes (${names}) are in every Reviewed image. The auto fill has nothing to add either.`,
    },
    reviewedOnly: "Reviewed images only",
    reviewedOnlySub: (reviewed: number, unreviewed: number) =>
      `${reviewed.toLocaleString("en-US")} reviewed. Off, ${unreviewed.toLocaleString("en-US")} unreviewed go in too.`,
    noReviewed:
      'No reviewed images. Review some first or turn off "Reviewed images only".',
    withUnreviewed: "Includes unreviewed",
    tabs: { images: "Images", sets: "Training Data" },
    tabsLabel: "Dataset views",
    title: "Training Data",
    count: (n: number, size: string) => `${n} · files ${size}`,
    newSet: "New Training Data",
    emptyTitle: "No training data yet",
    emptyText:
      "Choose the classes to learn; Reviewed images are split into train and val. Originals stay as they are.",
    cols: {
      classes: "Classes",
      size: "Size",
      created: "Created",
      name: "Name",
      images: "Images",
      split: "train / val",
      tiles: "Tiles",
      tile: "Tile",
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
      new: "New",
      building: "Building…",
      failed: "Couldn't build",
      changed: (n: number) => (n > 0 ? `${n} changed` : "Changed"),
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
      `This deletes the tile PNGs and training files (${size}). The record (split, tile settings, class numbers) stays, and the same files can be built again.`,
    deleteFilesConfirm: (size: string) => `Delete ${size}`,
    deleteSetTitle: (name: string) => `Delete ${name}?`,
    deleteSetText: (size: string) =>
      `This deletes the made images and label files (${size}). Original images and labels stay. It can't be undone.`,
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
    tileOverlap: "% Overlap",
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
    stepFiles: "Writing the training files",
    stepTiles: "Cutting tiles",
    stepStopped: "Stopped",
    toList: "Training Data List",
    retry: "Try Again",
    copyTitle: "Copy the originals?",
    copyText:
      "Originals can't be linked on this disk, so they are copied into the training data folder.",
    copyNeeded: (b: string) => `About ${b} needed`,
    copyFree: (b: string) => `${b} free`,
    copyConfirm: "Copy and Make",
    // S09
    back: "List",
    readOnly: "View only",
    fixInDataset: "Fix in Dataset",
    classCol: "Class",
    valShare: "val share",
    background: "Background (images)",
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
  runs: {
    title: "Training",
    start: "Start Training…",
    select: (name: string) => `Select ${name}`,
    selectAll: "Select All",
    runningNoDelete: "Stop a running training before you delete it.",
    deleteSelected: (n: number) => (n === 1 ? "Delete…" : `Delete ${n}…`),
    deleteRunsTitle: (name: string, n: number) =>
      n === 1 ? `Delete ${name}?` : `Delete ${n} training runs?`,
    deleteRunsGone: (size: string) =>
      `Training records, scores, weights (best.pt, last.pt), logs and charts, ${size}`,
    deleteRunsUsed:
      "They leave the model lists of Inference, Auto-label and Compare Models",
    deleteRunsStarted: (n: number) =>
      `${n} ${n === 1 ? "training run" : "training runs"} started from these models stay; their start weights show as "—"`,
    deleteRunsKeep:
      "The training data, original images and labels, labels already added by Auto-label, and inference results on screen",
    deleteRunsConfirm: (n: number) =>
      n === 1 ? "Delete Training" : `Delete ${n} Training Runs`,
    deletedRuns: (n: number) =>
      n === 1 ? "Training deleted" : `${n} training runs deleted`,
    emptyTitle: "No training yet",
    emptyText:
      "Pick a Training Set and start training. The defaults are good enough to begin.",
    noSetTitle: "Make a Training Set first",
    noSetText: "Training starts from a Training Set.",
    toSets: "Go to Training Sets",
    importedHere: "Imported models aren't here; they are in Models.",
    runName: (n: number) => `Run ${n}`,
    cols: {
      run: "Run",
      set: "Training Set",
      base: "Base",
      status: "Status",
      start: "Start",
    },
    chip: {
      running: "Running",
      done: "Done",
      failed: "Failed",
      stopped: "Stopped",
      interrupted: "Interrupted",
      cantResume: "Can't Resume",
      noModel: "No Model",
    },
    deletedSet: "(deleted)",
    // UI-37
    sheetTitle: "Start Training",
    sheetFoot: "Runs with the same values as the yolo CLI",
    form: {
      desc: "Pick the training data and the model to start from, then check the settings.",
      dataModel: "Data and Model",
      settings: "Training Settings",
      set: "Training Data",
      setHelp: (train: string, val: string, tile: number | null) =>
        `train ${train} · val ${val} · ${tile === null ? "no tiles" : `tile ${tile}`}`,
      base: "Start From",
      got: "downloaded",
      notGot: "not downloaded yet",
      mine: "my model",
      imported: "imported model",
      epochsHelp: "How many times to go through all the data",
      imgszHelp: "The side length used for training",
      batchHelp: "Images seen at once · Auto fits the memory",
      device: "Device",
      deviceHelp: (d: string) =>
        d === "mps"
          ? "MPS = Apple GPU"
          : d === "cuda"
            ? "CUDA = NVIDIA GPU"
            : "",
      advanced: (n: number) => `${n} Advanced Settings`,
      unchanged: "All defaults",
      changed: (n: number) => `${n} changed`,
      patienceHelp: "Epochs to wait without improvement before stopping",
      lr0Help: "Optimizer Auto picks it",
      summary: "What You Get",
      images: "Images",
      imageCount: (n: string) => n,
      eta: "Estimated Time",
      etaValue: (min: number) =>
        min < 60
          ? `About ${min} min`
          : `About ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`,
      optimizer: "Optimizer",
      // Ultralytics' own names (yolo CLI), the same in both languages.
      advLabels: {
        patience: "Patience",
        workers: "Workers",
        lr0: "lr0",
        fliplr: "Flip LR",
        flipud: "Flip UD",
        degrees: "Degrees",
        scale: "Scale",
        mosaic: "Mosaic",
        mixup: "Mixup",
      },
      epochsBig: (n: number) => `${n} epochs`,
      summaryLine: (base: string, imgsz: number, batch: string) =>
        `From ${base} · ${imgsz}px · Batch ${batch}`,
      split: (train: string, val: string) => `train ${train} · val ${val}`,
      classes: "Classes",
      classCount: (n: number) => `${n}`,
      adv: "Advanced",
      advDefault: "Defaults",
      noWeightsTitle: (name: string) => `${name} isn't downloaded yet`,
      noWeightsText:
        "Get it in Settings › Components or right here. Training can't start while it downloads.",
      noFilesTitle: "The set's files are missing",
      noFilesText:
        "They were deleted or moved. You can make them again with the same settings on the Training Data screen.",
      noFilesRow: "The set's files are missing. Make the training data again.",
      fix: (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`),
      getFirst: "You can start once the model is downloaded",
    },
    set: "Training Set",
    base: "Base Model",
    official: "Official Weights",
    mine: "My Models",
    imported: "Imported",
    notDownloaded: "not downloaded",
    device: "Device",
    deviceAuto: (d: string) => `${d} (Engine)`,
    advanced: "Advanced",
    optimizerAuto: "Auto",
    sameTile: (n: number) =>
      `Image Size ${n} is the same as the Training Set's Tile ${n}.`,
    imgszNotTile: (imgsz: number, tile: number) =>
      `Image Size ${imgsz} differs from the Training Set's Tile ${tile}.`,
    namesDiffer:
      "Class names differ from the Base Model's. Fine-tuning still works.",
    valMixed: (n: number) =>
      `The Base Model saw ${n} of these val images in training. Scores may read high.`,
    importedVal:
      "An imported model may have seen these val images. Scores may read high.",
    noWeights:
      "The start weights aren't downloaded yet. Get them in Settings › Components.",
    getNow: "Get Now",
    noFiles: "This Set has no files.",
    buildAgain: "Build Again",
    noBoxes: "train has 0 boxes. Training can't start.",
    fromLast: (n: number) =>
      `Starts from this run's last.pt (epoch ${n}). Epochs count from 1 again.`,
    fromBest: "Starts from this run's best.pt. Epochs count from 1 again.",
    cancel: "Cancel",
    startNow: "Start Training",
    outOfRange: (lo: number, hi: number) => `${lo}–${hi}`,
    // UI-38 · 38a
    engineTitle: "The Training Engine is needed",
    engineText: (size: string) =>
      `To train, get the Training Engine${size ? ` (${size})` : ""}. You can do other work while it downloads.`,
    updateTitle: "Update the Training Engine?",
    updateBanner:
      "Update the Training Engine. The app was updated and the engine version changed; training and inference wait for the update.",
    update: "Update…",
    later: "Later",
    updateNow: (size: string) => (size ? `Update Now · ${size}` : "Update Now"),
    updating: (done: string, total: string) =>
      `Training Engine · ${done} / ${total}`,
    updatingPct: (p: number, min: number | null) =>
      `Updating Training Engine · ${p}%${min === null ? "" : ` · about ${min} min left`}`,
    updatingWait: "Updating the training engine…",
    updateFailed: "Couldn't download it.",
    retry: "Retry",
    // UI-39
    engineLead:
      "Training runs on the Training Engine. It goes on once downloaded.",
    busyLead: "Start after it ends, or stop it and start now.",
    busyOtherTitle: "Another Job Is Running",
    busyOtherLead: "Start after it ends.",
    alName: "Auto-label",
    alProg: (n: number, total: number) =>
      `${n.toLocaleString("en-US")} / ${total.toLocaleString("en-US")} images`,
    busyKeepAl: (n: number) =>
      `Stopping keeps the ${n.toLocaleString("en-US")} done`,
    busyKeepRun: (n: number) => `Stopping keeps up to Epoch ${n}`,
    stopAlStart: "Stop Auto-label and Start",
    stopKeptLine: (n: number) => `Up to Epoch ${n} is kept`,
    stopNoneLine: "Nothing is kept yet",
    keepTraining: "Keep Training",
    busyTitle: "Another job is using the GPU",
    busyAutolabel: (n: number, total: number) =>
      `Auto-label is running (${n}/${total}). Start after it ends, or stop it and start. The ${n} images it finished stay.`,
    busyRun: (name: string, ep: number, total: number, kept: number | null) =>
      `${name} is training (Epoch ${ep} / ${total}). Start after it ends, or stop it and start. ${kept === null ? "Nothing is kept yet." : `Epochs up to ${kept} stay.`}`,
    busyOther: "Another job is running. Start after it ends.",
    stopAutolabelStart: "Stop Auto-label and Start",
    stopRunStart: (name: string) => `Stop ${name} and Start`,
    // UI-41
    epochOf: (n: number, total: number) => `Epoch ${n} / ${total}`,
    starting: "Starting…",
    left: (t: string) => `About ${t} left`,
    stop: "Stop",
    back: "Training",
    tabs: {
      metrics: "Metrics",
      perClass: "Per Class",
      plots: "Plots",
      log: "Log",
      args: "Arguments",
    },
    chartsWait: "Graphs appear when the first Epoch ends",
    stopTitle: "Stop training?",
    stopKept: (n: number) => `Epochs up to ${n} stay.`,
    stopNone: "Nothing is kept yet.",
    keepGoing: "Continue",
    stopConfirm: "Stop",
    // UI-42
    again: "Train Again…",
    autolabelWith: "Auto-label with This",
    openModel: "Open Model",
    sum: {
      set: "Training Set",
      base: "Base Model",
      settings: "Settings",
      map: "mAP50-95",
      model: "Model",
      time: "Time",
    },
    officialShort: "Official",
    myModel: "My Model",
    checkpoint: "Checkpoint",
    bestAt: (n: number) => `best Epoch ${n}`,
    lossChart: "Loss",
    prChart: "Precision · Recall",
    lrChart: "LR",
    epochTable: "Epoch table",
    epoch: "Epoch",
    tipTitle: (n: number) => `Epoch ${n}`,
    chartLabel: (name: string, n: number) => `${name}, to Epoch ${n}`,
    // UI-42a
    againTitle: "Train Again",
    againSub: (name: string, state: string, n: number, total: number) =>
      `${name} · ${state} ${n} / ${total}`,
    hasWeights: (w: string) => `${w}.pt kept`,
    resume: (n: number) => `Resume from Epoch ${n}`,
    resumeText: () => "Picks up where it stopped, with the same settings.",
    newFrom: "New Training from These Weights",
    newFromText: (w: string) =>
      `Opens a new run that starts from this run's ${w}.pt.`,
    same: "Train Again the Same Way",
    sameText:
      "Same training data and settings, from the start. Kept as a new record.",
    whyEngine: "The engine changed, so it can't continue.",
    whyNot: "This run can't continue.",
    continue: "Continue",
    againGo: {
      resume: "Continue Training",
      new: "Open Settings",
      same: "Train Again",
    },
    // UI-43
    perClassChart: "mAP50-95 by Class",
    perClassNone: "No per-class scores yet.",
    classCol: "Class",
    imagesCol: "Images",
    boxesCol: "Boxes",
    moreClasses: (n: number) => `${n} more classes not drawn`,
    // UI-44
    noPlots: "This run left no plots",
    plotOf: (i: number, n: number) => `${i} / ${n}`,
    plotStatus: (i: number, n: number) => `${i} / ${n} · ← → to move`,
    prev: "Previous",
    next: "Next",
    close: "Close",
    // UI-45
    copy: "Copy",
    reveal: "Reveal in Finder",
    revealWin: "Show in Explorer",
    copied: "Copied",
    noLog: "No log yet.",
    // UI-46
    argCol: "Argument",
    valueCol: "Value",
    copyCommand: "Copy as yolo Command",
    // UI-47
    failedAt: (n: number) => `Stopped at Epoch ${n}`,
    failedBefore: "Training didn't start",
    cutAt: (n: number) => `Cut off at Epoch ${n}.`,
    keptLast: "The last.pt up to the finished Epochs is kept.",
    fail: {
      out_of_memory:
        "Not enough GPU memory. Lower Batch or Image Size and start again.",
      data_error: "The data couldn't be read.",
      bad_start: "It couldn't start.",
      checkpoint_rejected: "The start weights failed the safety check.",
      update_needed: "The Training Engine needs an update.",
      internal: "It stopped with an error.",
    },
    viewLog: "View Log",
    smallerBatch: "Retry with Smaller Batch",
    done: (name: string) => `${name} finished`,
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
  models: {
    importButton: "Import Model…",
    checking: "Checking…",
    imported: "Imported",
    importedTitle: "Model imported",
    importedDesc: "Added to this workspace",
    file: "File",
    inputSize: "Input size",
    classCount: (n: number) => `${n} classes`,
    namesNote: "(names from the file, shown as text only)",
    madeWith: "Made with",
    safe: "Safe to open.",
    importedNote:
      'Imported models appear in Training History as "Imported". You can pick them in Inference Test and as start weights. The file was copied into the workspace.',
    ok: "OK",
    rejectedTitle: "Can't import the model",
    cannotOpen: "This file can't be opened.",
    reasons: {
      tooLarge: "This file is larger than the models this app can open.",
      corrupt: "This file is damaged or isn't a model file.",
      format:
        "This file is a model format this app doesn't support (TorchScript).",
      kind: "This model type isn't supported, or the file was made with another version of Ultralytics.",
      unsafe: "This file contains content that can't be opened safely.",
      noModel: "This file has only weights, without the model structure.",
      unknown: "This file couldn't be opened for an unknown reason.",
      link: "This file is a link (alias), so it wasn't opened. Choose the original file it points to.",
      notFile: "The chosen item isn't a file. Choose a model file (.pt).",
    },
    leftAsIs: "The file was left as it is.",
    foundNames: (names: string) => `Names found in the file: ${names}`,
    canDo: "What you can do",
    foundTitle: "Names found in the file",
    todo: [
      "Ask whoever made the model to save it again in the official Ultralytics format.",
      "If you have the original data, train again in this app.",
      "Start fresh from pretrained weights.",
    ],
    close: "Close",
    pickAnother: "Choose Another File…",
    importedDetail: "Imported model",
    model: "Model",
    classes: "Classes",
    record: "Import record",
    original: "Original file",
    check: "Check",
    checkValue: (when: string) => `Safe to open · ${when}`,
    toInference: "To Inference Test",
    trainFrom: "Start Training from These Weights…",
    rowLine: (name: string, n: number) => `${name} · ${n} classes`,
    pickerOption: (name: string, n: number) =>
      `${name} · imported · ${n} classes`,
    group: {
      pretrained: "Pretrained weights",
      mine: "My models",
      imported: "Imported models",
    },
    startWarnUnknownVal:
      "There's no telling which images the imported model was trained on. If it already saw this training data's val images, val scores read higher than they are.",
    startWarnNames:
      "Class names differ, so each class starts from the earlier class with the same number. If they mean different things, start from pretrained weights.",
  },
  modelsPage: {
    deleteRunGone: (size: string) => `best.pt and last.pt, ${size}`,
    deleteRunKeep: "The run record and scores",
    deleteImportedGone: (file: string, size: string) => `${file}, ${size}`,
    cols: {
      model: "Model",
      from: "From",
      classes: "Classes",
      size: "Size",
    },
    mine: "My Models",
    baseGroup: "Base Models",
    official: "Official · COCO",
    training: "Training",
    imported: "Imported",
    mineEmpty: "Models you train, or .pt files you import, show up here.",
    noBase: "No base models downloaded",
    more: "Get other sizes and families in Components.",
    openComponents: "Open Components",
    emptyTitle: "No models yet",
    emptyText:
      "Download a base model to use right away, or import a .pt trained elsewhere. Models you train show up here too.",
    emptyGet: "Get Base Models in Components",
    readFailed:
      "Couldn't read the model list. Check the work folder and try again.",
    back: "Models",
    rename: "Rename",
    nameLabel: "Model name",
    exportBtn: "Export",
    deleteBtn: "Delete…",
    useInference: "Use for Inference",
    from: "From",
    base: "Base",
    trainedNote: "— where Auto-label, Validation, Compare and Inference start",
    files: "Files",
    valCount: (n: number) => `(val ${n.toLocaleString()} images)`,
    renameNote: "Renaming keeps the training record as it is.",
    missing: "Can't find the model file",
    deleteTitle: (name: string) => `Delete "${name}"?`,
    deleteRun: (size: string) =>
      `Deletes best.pt and last.pt (${size}). The training record and scores stay. This can't be undone.`,
    deleteImported: (file: string, size: string) =>
      `Deletes ${file} (${size}). This can't be undone.`,
    deleteConfirm: "Delete Model",
    cancel: "Cancel",
    taken: "That name is already used",
    importTitle: "Import Model",
    importLead: "Brings a .pt file into this project as a model.",
    nameGroup: "Name",
    fix: (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`),
    task: "Task",
    detect: "Detect",
    importNote: "Matched to this project's classes by name",
    importBtn: "Import",
    importTaken: "A model has this name. Enter another name",
    nameEmpty: "Enter a name",
  },
  evaluate: {
    valEmptyTitle: "No model to validate",
    valEmptyText:
      "Finish a training run or import a model to score it on a Training Set's val.",
    goTraining: "Go to Training",
    noResultTitle: "No validation result yet",
    noResultText: "Choose a model and data on the right, then run validation",
    settings: "Validation settings",
    settingsHead: "Settings",
    runningTitle: "Validating",
    run: "Run Validation",
    stop: "Stop",
    model: "Model",
    data: "Data",
    mode: "Mode",
    setLabel: (name: string, n: number, tiled: boolean) =>
      `${name} · val ${n.toLocaleString()} ${tiled ? "tiles" : "images"}`,
    noSets: "No Training Set is built yet.",
    toSets: "Go to Training Sets",
    classCol: "Class",
    sameAsYolo:
      "Same score as yolo val. To see several models side by side, use",
    toCompare: "Compare Models",
    classMismatch: "The classes don't match the Training Set.",
    valDone: (model: string) => `Validation finished · ${model}`,
    valDoneText: (map: string, set: string) => `mAP50-95 ${map} · ${set}`,
    engineVal: (size: string) =>
      `Validation runs on the Training Engine. It starts right after the download${size ? ` (${size})` : ""}.`,
    engineCompare: (size: string) =>
      `Compare Models runs on the Training Engine. It starts right after the download${size ? ` (${size})` : ""}.`,
    compareRun: "Run Compare",
    history: "History",
    historyHead: "Past comparisons",
    historyEmpty: "No past comparisons",
    historyRow: (set: string, n: number) => `${set} · ${n} rows`,
    needTwo: "You need two or more models to compare",
    colFull: "Full · Image Size",
    colTiled: "Tiled · Tile Size · Overlap",
    trainedCol: "Trained Size",
    modeCol: "Mode",
    pick: (name: string, mode: string) => `${name} ${mode}`,
    rows: (models: number, rows: number) =>
      `${models} models × modes = ${rows} rows to measure. Scored the same way as Validation (yolo val).`,
    modeFull: (size: number) => `Full ${size}px`,
    modeTiled: (size: number, overlap: number) =>
      `Tiled ${size}px · Overlap ${overlap}px`,
    toFixRun: (n: number) =>
      `${n} ${n === 1 ? "value" : "values"} to fix — Compare takes you there`,
    chip: {
      wait: "Waiting",
      run: "Running",
      stop: "Stopped",
      fail: "Failed",
    },
    compareDone: "Model comparison finished",
    compareDoneText: (n: number, map: string, name: string, mode: string) =>
      `${n} rows · highest mAP50-95 ${map} (${name} · ${mode})`,
    sortBy: (col: string) => `Sort by ${col}`,
    openRow: (name: string, mode: string) =>
      `${name} ${mode}: curves and mistakes`,
    tallyTip: "Counted at Confidence 0.25 and IoU 0.45",
    detail: {
      curves: "P / R / F1 vs Confidence",
      matrix: "Confusion Matrix",
      truth: "Truth",
      predicted: "Predicted",
      bg: "BG",
      cell: (truth: string, pred: string, n: number) =>
        `Truth ${truth} · Predicted ${pred} · Count ${n}`,
      basis: (conf: number, iou: number) => `Confidence ${conf} · IoU ${iou}`,
      matrixDropped: "The matrix was too large to keep.",
      hiddenClasses: (n: number) =>
        n === 1
          ? "1 class with no boxes is left out."
          : `${n} classes with no boxes are left out.`,
      wrong: "Images with the Most Mistakes",
      wrongOf: (shown: number, total: number) => `${shown} of ${total}`,
      noWrong: "No mistakes at Confidence 0.25.",
      noDetail:
        "This score was measured before curves were kept. Run Compare again to see them.",
      imageGone: "This image is no longer in the project.",
      boxesDropped: "Boxes weren't kept because the result was too large.",
      openImage: "Open Image",
      prev: "Previous Image",
      next: "Next Image",
      close: "Close",
    },
  },
  scores: {
    sliceName: "Slice score",
    tileName: "Tile score",
    plainName: "Score",
    sliceSub: (n: number) => `${n} full-size val images`,
    tileSub: (n: number) => `same as yolo val · ${n} val tiles`,
    plainSub: (n: number) => `${n} val images`,
    sliceCfg: (tile: number, stride: number, match: string, t: number) =>
      `Tile ${tile} · stride ${stride} · overlap ${match} ${t}`,
    plainCfg: (imgsz: number, batch: number, conf: number, iou: number) =>
      `Input ${imgsz} · batch ${batch} · conf ${conf} · iou ${iou}`,
    tileNote: "Measured on cut tiles. For whole images, see the slice score.",
    differNote:
      "The two scores are measured differently (tiles vs. whole images, batch shapes), so they can differ by about 0.04–0.11.",
    notYet: "Not measured yet",
    measure: "Measure Score",
    measureAgain: "Measure Again",
    measuring: "Measuring score…",
    progress: (done: number, total: number) => `${done} / ${total}`,
    stop: "Stop",
    stopped: "Stopped. No score was recorded.",
    set: "Training data",
    noSet:
      "No training data with files and the same class count as this model.",
    match: "Overlap measure",
    threshold: "Overlap threshold",
    thresholdBad: "Use 0.1 to 0.9 in steps of 0.05.",
    perClass: "Per-class score",
    perClassSlice: "Per-class slice score",
    namesDiffer:
      "The model's class names differ from this training data's. Classes were compared by number.",
    wide: (n: number) =>
      `${n} boxes are wider than the tile overlap; slicing can split them.`,
    help: "P is the share of found boxes that are right; R is the share of boxes that were found.",
    measuredAt: (when: string, device: string) =>
      `Measured ${when} · ${device}`,
    noModel: "This run left no model, so there is no score to measure.",
    failed: {
      classMismatch:
        "The model and the training data have different class counts.",
      data: "Couldn't read the training data or an image. Rebuild the training data.",
      memory: "Out of device memory.",
      update: "The training engine needs an update. Open Settings.",
      failed: "The job couldn't finish. Try again.",
    },
  },
  inference: {
    model: "Model",
    openFile: "Open File…",
    openImage: "Open Image",
    run: "Run",
    noModelTitle: "No model yet",
    noModelText: "Finish a training or import a model to test it here.",
    noModelRunsText:
      "Your trainings stopped before their first validation, so there's no model. Resume one in Runs or import a model.",
    seeRuns: "See Trainings",
    partialName: (run: string, done: number, total: number) =>
      `${run} · Stopped · ${done}/${total} epochs`,
    close: "Close",
    fileButton: (name: string) => `${name}, current file`,
    lockedRun: "Can’t replace or close while running",
    lockedRunHint:
      "You can’t replace or close the file while inference runs. Press Stop… to end it.",
    lockedPrep: "Can’t replace or close while preparing",
    lockedPrepHint:
      "You can’t replace or close the video while it’s being prepared. Press Stop to end it.",
    busy: {
      training: "Inference Test isn't available during training",
      validation:
        "Inference Test isn't available while scores are being measured",
      tiles:
        "Inference Test isn't available while training data is being built",
    },
    busyText: "Available as soon as the job ends",
    seeTraining: "See Training Progress",
    seeSets: "See Training Data",
    settingsHead: "Settings",
    resultHead: "Results",
    runIdleFrames: (n: number) => `${n.toLocaleString("en-US")} frames`,
    runningTitle: "Running inference",
    runLeft: (sec: number) =>
      sec < 60
        ? `about ${sec} s left`
        : `about ${Math.round(sec / 60)} min left`,
    done: "Done",
    doneTime: (ms: number) => `Done · ${ms} ms`,
    doneFrames: (n: number) => `Done · ${n.toLocaleString("en-US")} frames`,
    runAgain: "Run Again",
    saveResult: "Save Result…",
    resultName: (stem: string) => `${stem} result`,
    resultSaved: "Result saved",
    resultFailed: "Couldn't save the result",
    stopped: "Stopped",
    pickTitle: "Choose an Image",
    pickDesc: (name: string) => `Images in ${name}`,
    noImages: "This project has no images.",
    cancel: "Cancel",
    rejects: {
      SYMLINK: "a link (alias), not the file itself",
      NOT_FILE: "not a file",
    },
    rejected: (why: string) => `Couldn't open the image: ${why}.`,
    confBad: "Enter a value from 0.05 to 0.95.",
    mediaImage: "Image",
    mediaVideo: "Video",
    media: "Input",
    converting: (pct: number) => `Converting for playback · ${pct}%`,
    preparingCopy: "Checking the video…",
    firstPart: "Preparing the first part…",
    play: "Play",
    pause: "Pause",
    waiting: "Waiting for results",
    position: "Playback position",
    frameNo: (n: string) => `Frame ${n}`,
    played: "Played",
    readyLegend: "Results ready",
    notYet: "Not yet",
    realFps: (fps: string) => `${fps} fps`,
    videoInfo: (w: number, h: number, fps: string) => `${w} × ${h} · ${fps}fps`,
    convertedNote: "Converted to mp4",
    videoRejected:
      "Can't open this video. It's damaged or in an unsupported format.",
    videoBroken: "The video file is damaged, so its results were cleared.",
    settings: "Inference settings",
    merge: "Tile Merging",
    mergeIou: "Merge IoU",
    mergeIos: "Merge IoS",
    mergeBy: "Merge By",
    mergeBad: "Enter a value from 0.3 to 0.9.",
    colClass: "Class",
    colCount: "Count",
    colFrame: "This Frame",
    chooseImages: "Choose from Images…",
    official: "Official weights",
    mine: "My models",
    ffmpegTitle: "FFmpeg is needed to run videos",
    ffmpegText: (size: string) =>
      `Continues right here once it's downloaded${size ? ` · ${size}` : ""}`,
    framesValue: (done: number, total: number) =>
      `${done.toLocaleString("en-US")} / ${total.toLocaleString("en-US")} frames`,
    lockedNote: "Locked while inference runs",
    revert: "Revert",
    changedDot: "Differs from the result",
    invalidRun: "Fix the invalid value to run",
    mergeBadShort: (name: string) => `Check ${name}`,
    staleTitle: (n: number) =>
      n === 1
        ? "1 setting differs from the result"
        : `${n} settings differ from the result`,
    stoppedAt: (a: number, b: number) =>
      `Up to frame ${a.toLocaleString("en-US")} of ${b.toLocaleString("en-US")}`,
    failedTitle: "Inference didn't finish",
    stopping: "Stopping…",
    openVideo: "Open Video…",
    engineTitle: "The training engine isn't installed",
    engineText: "Install it in Components to use this screen",
    noMineShort: "No models of yours",
    failMemory: "Not enough device memory. Try Tiled or a smaller size.",
    failMemoryTiled: "Not enough device memory. Try a smaller Tile Size.",
    tooManyTitle: "Stopped: too many boxes",
    tooManyText: "Try a higher Confidence",
    fitOverlap: (px: number) => `Fit to ${px}px`,
  },
  autolabel: {
    modelsHelpShort: "Size per model, starting at its Trained Size",
    makes: "What You Get",
    confHelp:
      "Lower than inference (0.50): fewer missed boxes, removed in review",
    between: (lo: number, hi: number) => `Enter a value from ${lo} to ${hi}`,
    marginBad: "Enter a whole number from 0 to 64",
    perClassBad: "Enter a whole number of 1 or more",
    desc: "A model puts boxes on first, and a person reviews them.",
    classMatch: "Class Matching",
    advancedN: (n: number) => `${n} Advanced Settings`,
    mode2: "Mode",
    newClasses: "New Classes",
    ignored: "Not Added",
    countOf: (n: number, names: string) => (n ? `${n} · ${names}` : "None"),
    scopeNote: "Results go in as Not Reviewed",
    engineNeed: (size: string) =>
      size
        ? `The Training Engine is needed (${size})`
        : "The Training Engine is needed",
    engineBand:
      "Auto-label runs on the Training Engine. You can keep choosing while it downloads, and start once it is in.",
    engineBandGetting: (done: string, size: string) =>
      done && size ? `Downloading · ${done} / ${size}` : "Downloading…",
    engineFirst: "You can start once the engine is in",
    noModelsStatus: "Add at least one model",
    fix: (n: number) => (n === 1 ? "1 thing to fix" : `${n} things to fix`),
    stopDone: (n: number) => `The ${n.toLocaleString()} done stay`,
    stopLeft: (n: number) => `The ${n.toLocaleString()} left aren't done`,
    keepGoing: "Keep Going",
    open: "Auto-label",
    openSelected: "Auto-label Selected",
    openMenu: "Auto-label…",
    openUnlabeled: "Auto-label Not Reviewed",
    title: "Auto-label",
    images: "Images",
    scope: "Target Images",
    notReviewed: (n: number) => `Not Reviewed (${n.toLocaleString()})`,
    selected: (n: number) => `Selected (${n.toLocaleString()})`,
    all: (n: number) => `All (${n.toLocaleString()})`,
    skipHuman: "Images with labels a person made are skipped.",
    redo: "Redo Reviewed too",
    redoHint: "(a new revision, back to Not Reviewed)",
    models: "Models",
    mine: "My Model",
    imported: "Imported",
    official: "Official",
    trainedSize: (n: number) => `Trained Size ${n}px`,
    mode: "Inference Mode",
    full: "Full",
    tiled: "Tiled",
    sizeBad: "Enter a multiple of 32 from 320 to 1920.",
    overlapBad: "Enter 0 to 50.",
    tileExample: (size: number, overlap: number) =>
      `Tiled (Tile Size ${size}px · Overlap ${overlap}%), e.g. one 1920×1080px photo →`,
    tileCount: (x: number, y: number) =>
      `${x} across × ${y} down = ${x * y} tiles`,
    addModel: "Add Model",
    remove: (name: string) => `Remove ${name}`,
    modelsHelp:
      "Each model has its own size, starting at its Trained Size. Tiled cuts the photo into pieces, runs each and merges the boxes.",
    noModels: "No model to use.",
    noModelsHint: "Get the official weights or train a model.",
    getWeights: "Get Start Weights",
    classes: "Classes",
    modelClass: "Model Class",
    project: "→ Project",
    ignore: "Ignore",
    newClass: (name: string) => `New Class “${name}”`,
    readingClasses: (model: string) => `Reading the classes of ${model}…`,
    classesHelp: "Matched by name; classes not in the project are ignored",
    allIgnored: (model: string) => `${model}: pick at least one class.`,
    advanced: "Advanced",
    wbfIou: "WBF IoU",
    mergeIou: "Tiled: Merge IoU",
    perClass: "Max per Class",
    noLimit: "—",
    wbfOnlyMany: "Used with two or more models.",
    mergeOnlyTiled: "Used when a model is Tiled.",
    batchAuto: "Auto (8)",
    batchN: (n: number) => `${n} at a time`,
    addHuman: "Add boxes to images with human labels too",
    footer: (n: number) =>
      `${n.toLocaleString()} images · results Not Reviewed`,
    training: "You can start once training ends",
    busy: "Another job is running. Start once it ends.",
    cancel: "Cancel",
    start: "Start",
    engineTitle: "The Training Engine is needed",
    engineText: (size: string) =>
      `Auto-label runs on the training engine. It starts as soon as the engine is in${size ? ` (${size})` : ""}.`,
    viewComponents: "View Components",
    getNow: "Get Now",
    engineGetting:
      "Getting the Training Engine. Auto-label starts once it is in.",
    running: "Auto-labeling",
    progress: (d: number, total: number) =>
      `${d.toLocaleString()} / ${total.toLocaleString()} images`,
    left: (sec: number) =>
      sec < 60
        ? `About ${sec} s left`
        : `About ${Math.round(sec / 60)} min left`,
    stop: "Stop",
    stopTitle: "Stop auto-labeling?",
    stopText: (done: number) =>
      `The ${done.toLocaleString()} finished images stay.`,
    continue: "Continue",
    doneTitle: "Auto-label finished",
    doneText: (n: number, empty: number) =>
      `Boxes put in ${n.toLocaleString()} images${empty > 0 ? ` (${empty.toLocaleString()} with no box)` : ""}. All are Not Reviewed.`,
    skipped: (stale: number, errors: number) =>
      stale + errors > 0
        ? `${(stale + errors).toLocaleString()} skipped (${[
            stale > 0 && `${stale.toLocaleString()} changed during the run`,
            errors > 0 && `${errors.toLocaleString()} unreadable`,
          ]
            .filter(Boolean)
            .join(", ")}).`
        : "",
    doneInbox: (n: number) =>
      `Added boxes to ${n.toLocaleString("en-US")} images. All not reviewed`,
    reviewImages: "Review Images",
    failedTitle: "Auto-label stopped",
    stoppedTitle: "Auto-label stopped",
    stoppedText: (n: number) => `Boxes on the first ${n} images stay.`,
    failedText: (n: number) =>
      `The ${n.toLocaleString()} finished images stay.`,
    oom: "Out of GPU memory. Use fewer models or a smaller Batch.",
    rejected:
      "The model didn't pass the safety check, so no image was labeled.",
  },
  notify: {
    title: "Notifications",
    readAll: "Mark All Read",
    clear: "Clear",
    today: "Today",
    yesterday: "Yesterday",
    emptyTitle: "No notifications",
    emptyText: "Jobs that finish or fail are kept here.",
    open: "Open",
    trainDone: "Training finished",
    trainStopped: "Training stopped",
    valDone: "Scores measured",
    valFailed: "Could not measure scores",
    left: (sec: number) => {
      const { soon, h, m } = leftParts(sec);
      if (soon) return "Almost done";
      return h > 0 ? `About ${h} h ${m} min left` : `About ${m} min left`;
    },
    job: {
      fold: "Collapse Progress",
      unfold: "Expand Progress",
      close: "Close Notification",
      more: (n: number) => `${n} more ${n === 1 ? "job" : "jobs"}`,
      stop: "Stop…",
      stopping: "Stopping…",
      keepGoing: "Keep Going",
      stopConfirm: "Stop",
      reading: "Reading the file…",
      names: {
        files: "Add Images",
        yolo: "Import Labeled Data",
        video: "Add Video",
        autolabel: "Auto-label",
        download: "Download",
        export: "Export",
        build: "Build Training Data",
        train: "Training",
        val: "Validation",
        compare: "Model Comparison",
        infer: "Inference",
      },
      get: (name: string) => `Download ${name}`,
      stoppedTitle: (name: string) => `${name} stopped`,
      failedTitle: (name: string) => `${name} failed`,
      ask: (name: string) => `Stop ${name}?`,
      kept: {
        files: (n: number) => `The ${n} images already in stay.`,
        video: "No frames are kept.",
        autolabel: (n: number, rest: number) =>
          `The ${n} images with boxes stay. Start again for the other ${rest}.`,
        download: "What was downloaded is removed.",
        export: "Nothing is written.",
        val: "The result is not saved.",
        infer: "What was found stays on screen (not saved).",
      },
    },
  },
  monitor: {
    kinds: {
      train: "Training",
      val: "Validation",
      compare: "Compare Models",
      autolabel: "Auto-label",
      infer: "Inference",
    },
    running: {
      train: "Training",
      val: "Validation",
      compare: "Compare Models",
      autolabel: "Auto-label",
      infer: "Inference",
    },
    units: {
      epoch: (n: number, of: number) => `Epoch ${n}/${of}`,
      image: (n: number, of: number) => `Image ${n}/${of}`,
      batch: (n: number, of: number) => `Batch ${n}/${of}`,
    },
    memory: (p: number) => `Memory ${p}%`,
    preparing: "Preparing",
    stopping: "Stopping…",
    elapsed: (t: string) => `${t} elapsed`,
    chipLabel: (kind: string, count: string | null, mem: number | null) =>
      [
        count ? `${kind} ${count}` : kind,
        mem === null ? null : `Memory ${mem}%`,
      ]
        .filter(Boolean)
        .join(", "),
    popoverLabel: "Job and resource usage",
    usageTitle: "Resource Usage",
    noJob:
      "No job is running. Progress shows here when you start training, validation or inference.",
    cpu: "CPU",
    mem: "Memory",
    gpu: "GPU",
    gpuMem: "GPU Memory",
    every: "Updates every 2 seconds",
    reading: "Reading…",
    unified: "The GPU shares this memory (Apple silicon).",
    memUsed: "Used",
    memTotal: "Total",
    memFree: "Free",
    peakOfTotal: (used: string, total: string) => `${used} GB of ${total} GB`,
    noGpu: "GPU usage isn't available on this device.",
    unreadable: "Can't read resource usage.",
    goToJob: "Go to Job",
    goTo: (job: string) => `Go to ${job}`,
    stopThere: (job: string) => `Stop it from the ${job} screen.`,
    stop: "Stop…",
    warnTitle: "Memory is almost full",
    warnText: (train: boolean) =>
      `${train ? "Training" : "The job"} may slow down or stop. Use a smaller Batch next time.`,
    peakMem: "Peak Memory",
    avgGpu: "Avg GPU Usage",
    wholeRun: "Whole run",
    soFar: "So far",
  },
  shell: {
    nav: "Sections",
    groups: { data: "Data", train: "Train", evaluate: "Evaluate", use: "Use" },
    items: {
      images: "Images",
      classes: "Classes",
      sets: "Training Sets",
      train: "Training",
      val: "Validation",
      compare: "Compare Models",
      models: "Models",
      infer: "Inference",
    },
    settings: "Settings",
  },
  quit: {
    askTitle: "Stop Training and Quit?",
    keepLine: (kept: number, next: number) =>
      `Up to Epoch ${kept} is kept; reopen to go on from ${next}`,
    noneLine: "Nothing is kept yet",
    stopQuit: "Stop and Quit",
    stoppingNow: "Stopping…",
    title: "Stop training and quit?",
    withCheckpoint: (current: number, next: number) =>
      `Training stops at epoch ${current}. When you open the app again, you can resume from epoch ${next} in Training History.`,
    noCheckpoint:
      "The first epoch hasn't finished, so no results are kept and training can't be resumed.",
    confirm: "Stop and Quit",
    stopping: "Stopping…",
    cancel: "Keep Training",
    /** Q38: other work that asks before quitting. */
    others: {
      autolabel: {
        title: "Stop auto-labeling and quit?",
        text: "Labels saved so far are kept.",
        cancel: "Keep Auto-labeling",
      },
      extract: {
        title: "Stop importing the video and quit?",
        text: "You can import the video again later.",
        cancel: "Keep Importing",
      },
      download: {
        title: "Stop downloading and quit?",
        text: "What's downloaded is kept. It resumes next time.",
        cancel: "Keep Downloading",
      },
    },
  },
  errors: {
    FOLDER_EXISTS: "A folder with this name already exists. Use another name.",
    FFMPEG_MISSING:
      "The video tool (ffmpeg) is not installed. Install it on the Install page.",
    FFMPEG_BROKEN:
      "The downloaded ffmpeg can't be used, so it wasn't installed. Try again.",
    VIDEO_REJECTED: "This video can't be imported.",
    INVALID_INPUT: "That value isn't allowed.",
    DB: "Couldn't save to the database.",
    IO: "Couldn't read or write a file.",
    SCHEMA_TOO_NEW:
      "This data was created by a newer version of the app. Please update the app.",
    NO_WORKSPACE: "Open a workspace folder first.",
    WORKSPACE_NOT_FOUND: "The workspace folder can't be found.",
    NOT_A_WORKSPACE:
      "This is not a VisionCraft project. For labeled data, use Start from Labeled Data….",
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
    VAL_EMPTY:
      "val has no images, so training can't start. Make the training set again with a val share.",
    WEIGHTS_MISSING: "The start weights file is missing.",
    MODEL_MISSING:
      "Can't find the model file. Choose another model or import it again.",
    TRAINING_SET_IN_USE:
      "A training or validation is using this training set, so its files can't be deleted or rebuilt.",
    RUN_NOT_RESUMABLE: "This training can't be resumed.",
    RESUME_VERSION_MISMATCH:
      "The training engine changed, so this training can't be resumed. Start a new training from these weights.",
    CLASS_MISMATCH:
      "The model and the training set have different numbers of classes, so it can't be validated.",
    UNKNOWN: "Something went wrong.",
    dismiss: "Dismiss",
  },
  /**
   * Technical value names stay in English in every locale; `tip` explains them (<Term>).
   * `words` are the screen words for core ideas. Change them here only.
   */
  terms: {
    imageSize: {
      name: "Image Size",
      tip: "Images are resized to this many pixels on the long side before the model sees them.",
    },
    tileSize: {
      name: "Tile Size",
      tip: "Large images are cut into square tiles of this many pixels.",
    },
    overlapPx: {
      name: "Overlap",
      tip: "How many px neighboring tiles share, so objects on a tile edge are not cut away. The last tile is pulled inside to end at the edge, so it can overlap more.",
    },
    overlap: {
      name: "Overlap",
      tip: "How much neighbouring tiles share, so objects on a tile edge aren't cut in half.",
    },
    edgeMargin: {
      name: "Edge Margin",
      tip: "A box touching a tile’s inner edge within this many pixels counts as cut, and whole boxes from the neighbouring tile are kept first. 0 turns it off.",
    },
    seed: {
      name: "Seed",
      tip: "The same seed splits and shuffles the same way every time.",
    },
    epochs: {
      name: "Epochs",
      tip: "How many times training goes through all training images.",
    },
    batch: {
      name: "Batch",
      tip: "How many images are learned at once. Larger needs more memory.",
    },
    confidence: {
      name: "Confidence",
      tip: "How sure the model is about a box, from 0 to 1. Boxes below the minimum are dropped.",
    },
    iou: {
      name: "IoU",
      tip: "How much two boxes overlap, from 0 (apart) to 1 (the same box).",
    },
    map50: {
      name: "mAP50",
      tip: "Detection accuracy when a box counts as right at IoU 0.5 or more. Higher is better.",
    },
    map5095: {
      name: "mAP50-95",
      tip: "Detection accuracy averaged over stricter IoU thresholds from 0.5 to 0.95. Higher is better.",
    },
    words: {
      trainingSet: "Training Set",
      reviewed: "Reviewed",
      empty: "Empty",
      class: "Class",
    },
  },
  dialog: {
    cantUndo: "Deleted items can't be brought back.",
    busyTitle: "A job is running",
    busyText:
      "You can delete once jobs like training, auto-label or adding finish.",
    ok: "OK",
    advanced: "Advanced",
    advancedSame: "Defaults",
    advancedChanged: (n: number) => `${n} changed`,
    advancedReset: "Restore Defaults",
    changed: "Differs from default",
    toFix: (n: number) => `${n} ${n === 1 ? "value" : "values"} to fix`,
    locked: "Can't be changed while running",
  },
};

export type Dict = typeof en;
