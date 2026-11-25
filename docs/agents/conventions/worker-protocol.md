---
title: 작업자 규약
description: Python 작업자를 띄우고 말을 주고받고 멈추는 규칙. 작업자를 부르거나 메시지·환경 변수·중지 처리를 고칠 때
---

# 작업자 규약

## 규칙
- 학습·추론 같은 무거운 일은 Python 작업자(`src-tauri/resources/worker/main.py`)가 한다. Rust는 `domain/job`의 `Runner`로 한 번에 하나만 띄운다. 이미 돌고 있으면 `JOB_BUSY`.
- 띄우는 명령은 `engine::job_spec`으로만 만든다: 엔진의 `.venv` Python에 `-I -B main.py`. 작업 디렉터리는 `<앱 데이터>/jobs/cwd`, 로그는 `jobs/logs/<시각ms>-<작업ID>.log`(최근 20개만 남김).
- 환경 변수는 비우고(`env_clear`) `job::worker_env`가 정한 것만 준다. 사용자 셸의 변수(`PYTHONPATH`, `UV_*`, 프록시 등)를 물려주지 않는다. 더할 때는 `worker_env`와 그 시험을 함께 고친다.
  - 늘 넣는 것: `YOLO_CONFIG_DIR=<앱 데이터>/yolo-config`, `TORCH_HOME`, `MPLCONFIGDIR`(둘 다 `jobs/` 아래), `YOLO_AUTOINSTALL=false`, `YOLO_OFFLINE=true`, `HF_HUB_OFFLINE=1`, `ULTRALYTICS_SAFE_LOAD=1`, `TORCH_FORCE_WEIGHTS_ONLY_LOAD=1`, `OPENCV_IO_MAX_IMAGE_PIXELS`, `OPENCV_FFMPEG_CAPTURE_OPTIONS=protocol_whitelist;file`, `TMPDIR`.
  - 물려받는 것: macOS는 `HOME`만, Windows는 `SYSTEMROOT`, `WINDIR`, `USERPROFILE`, `LOCALAPPDATA`, `APPDATA`, `TEMP`, `TMP`.
- 말은 JSON 한 줄씩(JSON Lines)이다. Rust → 작업자는 stdin, 작업자 → Rust는 처음 stdout이던 fd다. 작업자는 시작하자마자 그 fd를 복제해 쓰고 fd 1을 stderr로 돌린다(`guard.split_stdout`). 라이브러리의 `print`가 규약 줄에 섞이지 않게 하기 위해서다.
- 한 줄은 1 MiB(`job::MAX_LINE`)까지. 넘거나 JSON이 아니거나 모르는 `type`이면 `protocol-error`로 끝낸다.
- 작업자의 첫 줄은 `hello`(`protocol`, `python`, `python_full`, `torch`, `ultralytics`, `device`, `lock_sha256`)다. `protocol`이 `job::PROTOCOL`과 다르거나 `lock_sha256`·`python`이 앱이 기대하는 값(`engine::expect`)과 다르면 일을 보내지 않고 `update-needed`로 끝낸다. `hello` 전에 온 `failed`는 그대로 실패로 둔다.
- 그 뒤 메시지: `progress`(`batch_secs`는 중지 기한 계산에 쓰고 나머지는 화면에 그대로), `done`(`result`), `failed`(`code`, `message`, 그 밖의 필드는 `job::Status::Failed.fields`로 화면까지 간다). `done`·`failed` 없이 끝나면 `aborted`. 화면으로 가는 이벤트 이름과 값은 [events](events.md).
- 멈추기: stdin에 `stop`을 보내고 `max(10초, 가장 긴 배치 × 3 + 5초)`를 기다린 뒤 죽인다(`killed`). 배치가 한 번도 끝나지 않았으면 바로 죽인다. 작업자는 stdin이 닫히면 스스로 끝난다(`os._exit`).
- 작업자는 자기 프로세스 그룹(unix) 또는 Job Object(Windows, `KILL_ON_JOB_CLOSE`)에 넣고, 죽일 때 그룹째 죽인다. 앱이 끝날 때(`RunEvent::Exit`) `Runner::kill_now`.
- 작업자는 시작할 때 `guard.block_network`로 바깥 주소 연결을 막는다(로컬만 허용, 막으면 stderr에 `[guard] blocked network`).
- `.pt` 파일은 `safeload.check_checkpoint`를 거친 뒤에만 연다. 0단계 크기(`resources/engine/safeload.json`의 `max_bytes`), 1단계 zip 모양, 2단계 TorchScript 거부, 4단계 pickle REDUCE 이름 검사(`allowlist-reduce.txt` + `-extra.txt`). 3·5단계는 ai가 채운다.
- 크기 상한은 Rust `engine::job_spec`이 `safeload.json`에서 읽어 모든 시작 메시지에 `max_bytes`로 넣는다. 작업자는 이 값이 양의 정수가 아니면 `failed bad_start`로 끝내고, 값을 짐작해서 채우지 않는다.
- 작업 종류는 `main.py`의 `JOBS`(kind → 같은 폴더의 모듈)로 나눈다. 모듈은 `run(start, emit, stop) -> dict`를 둔다(`job.py`). `emit`은 `progress`만 보내고, 돌려준 dict가 `done.result`가 된다. 예상한 실패는 `JobFailed(code, message, **fields)`를 던진다. 시험용 가짜 모듈은 `src-tauri/tests/worker/fake_jobs/`에 있다.
- 작업 종류: `train`, `tile`, `val`, `predict-image`, `inspect-model`, `extract-frames`, `predict-video`, `autolabel`. 종류마다 시작 메시지·`progress`·`done.result` 모양은 `docs/heygent/engineering/vc-ai/ai-spec.md`에 있다. 모양을 바꾸면 그 문서를 함께 고친다. 이미 쓰이는 필드는 바꾸지 않고 더하기만 한다(`PROTOCOL` 그대로).
- `autolabel`은 결과를 메시지가 아니라 시작 메시지의 `out` 파일(JSON Lines, 이미지 하나당 한 줄)에 쓴다. 묶음마다 flush + fsync하고, 멈추거나 죽어도 끝난 묶음의 줄은 남는다. Rust는 `stage: "write"` 진행이 올 때마다 마지막 줄바꿈까지 읽어 바로 리비전으로 쓰고(읽은 자리를 기억해 같은 줄을 두 번 쓰지 않는다), 끝나거나 멈춘 뒤 한 번 더 읽는다. 줄바꿈 없는 마지막 줄은 버린다. `out`은 Rust가 작업 폴더 `jobs/` 안에 만들고 끝나면 지운다.
- `train`의 `epoch_end`에는 `metrics`(숫자만) 옆에 `lr`·`per_class`가 붙는다. best.pt로 한 마지막 검증은 `epoch_end`가 아니라 `done.result.final`로 온다.
- `val`의 `done.result`에는 상세 값(혼동행렬, 곡선, 틀린 이미지 등)이 붙어 커질 수 있다. 작업자가 900 KB 안으로 줄인다(줄이는 차례는 ai-spec "A1 더함"). `slice.edge_margin`이 없으면 타일 합치기는 merge-v1 그대로다.

## 왜
- 사용자 환경이 작업자에 새면 다른 Python 모듈이나 프록시가 섞여 같은 앱이 기기마다 다르게 돈다. 오프라인 변수는 Ultralytics가 몰래 받거나 설치하지 못하게 한다.
- `.pt`는 pickle이라 불러오는 순간 코드가 돈다. 열기 전에 이름 목록으로 거른다.
- 엔진과 앱의 lock이 다르면 결과가 달라지거나 깨진다. 띄우기 전에 `hello`로 막는다.

## 시험
- 작업자 Python 시험: [build-run](../build-run.md)의 Python 시험 명령. 시료는 `src-tauri/tests/worker/samples/`(번들 밖).
- 고아 프로세스 시험: `cargo test -- --ignored job_orphan`(`VC_ENGINE_PYTHON`으로 Python을 고름).
