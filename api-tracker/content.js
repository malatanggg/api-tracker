// API 호출 로그를 저장할 Map
const apiLogs = new Map();
let lastMouseX = 0;
let lastMouseY = 0;

// 네트워크 요청을 추적하기 위한 Map (URL -> { method, timestamp } 매핑)
const pendingRequests = new Map();

// 메모리 누수 방지를 위한 자동 정리 함수
function cleanupPendingRequests() {
  const now = Date.now();
  const TIMEOUT = 5000; // 5초

  for (const [url, data] of pendingRequests.entries()) {
    if (now - data.timestamp > TIMEOUT) {
      pendingRequests.delete(url);
    }
  }
}

// 주기적으로 오래된 요청들을 정리 (30초마다)
setInterval(() => {
  cleanupPendingRequests();
}, 30000);

// pendingRequests에 요청을 추가하는 헬퍼 함수
function addPendingRequest(url, method) {
  if (url) {
    pendingRequests.set(url, {
      method: method || "GET",
      timestamp: Date.now(),
    });
  }
}

// pendingRequests에서 메서드를 가져오는 헬퍼 함수
function getPendingRequestMethod(url) {
  const data = pendingRequests.get(url);
  return data ? data.method : null;
}

// axios 직접 monkey patch (실제 HTTP 요청을 가로챔)
const originalAxios = window.axios;
if (originalAxios) {
  const originalAxiosRequest = originalAxios.request;
  originalAxios.request = function (config) {
    // 요청 URL과 메서드를 매핑에 저장
    const method = (config.method || "GET").toUpperCase();
    addPendingRequest(config.url, method);

    // 클릭한 요소가 있으면 그것을 사용, 없으면 현재 활성화된 요소 사용
    let element = lastClickedElement || document.activeElement;
    if (!element || element === document.body) {
      element = document.elementFromPoint(lastMouseX, lastMouseY);
    }

    // 클릭 후 2000ms 이내의 API 호출만 감지 (더 정확한 타이밍)
    if (element && lastClickedElement && Date.now() - clickTimestamp < 2000) {
      const key = getElementKey(element);

      if (!apiLogs.has(key)) apiLogs.set(key, []);
      apiLogs.get(key).push({
        method,
        url: config.url,
        timestamp: Date.now(),
      });

      // 요청 처리 후 바로 삭제
      pendingRequests.delete(config.url);
    }
    return originalAxiosRequest.apply(this, arguments);
  };
}

// XMLHttpRequest도 추적 (axios가 내부적으로 사용)
const OriginalXHR = window.XMLHttpRequest;
function PatchedXHR() {
  const xhr = new OriginalXHR();
  let method = "GET";
  let url = "";
  let elementKey = null;

  const origOpen = xhr.open;
  xhr.open = function (m, u, ...rest) {
    method = (m || "GET").toUpperCase();
    url = u;

    // 요청 URL과 메서드를 매핑에 저장
    addPendingRequest(url, method);

    // 클릭한 요소가 있으면 그것을 사용
    let element = lastClickedElement || document.activeElement;
    if (!element || element === document.body) {
      element = document.elementFromPoint(lastMouseX, lastMouseY);
    }

    elementKey = element ? getElementKey(element) : null;

    return origOpen.apply(this, [m, u, ...rest]);
  };

  const origSend = xhr.send;
  xhr.send = function (...args) {
    // 클릭 후 2000ms 이내의 API 호출만 감지
    if (
      elementKey &&
      lastClickedElement &&
      Date.now() - clickTimestamp < 2000
    ) {
      if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
      apiLogs.get(elementKey).push({
        method,
        url,
        timestamp: Date.now(),
      });

      // 요청 처리 후 바로 삭제
      pendingRequests.delete(url);
    }
    return origSend.apply(this, args);
  };

  return xhr;
}
window.XMLHttpRequest = PatchedXHR;

// fetch monkey patch (클릭 기반 추적)
const originalFetch = window.fetch;
window.fetch = async function (...args) {
  const [url, options] = args;
  let method = (options?.method || "GET").toUpperCase();

  // 요청 URL과 메서드를 매핑에 저장
  addPendingRequest(url, method);

  // 클릭한 요소가 있으면 그것을 사용
  let element = lastClickedElement || document.activeElement;
  if (!element || element === document.body) {
    element = document.elementFromPoint(lastMouseX, lastMouseY);
  }

  // 클릭 후 2000ms 이내의 API 호출만 감지 (더 정확한 타이밍)
  if (element && lastClickedElement && Date.now() - clickTimestamp < 2000) {
    const key = getElementKey(element);

    if (!apiLogs.has(key)) apiLogs.set(key, []);
    apiLogs.get(key).push({
      method,
      url,
      timestamp: Date.now(),
    });

    // 요청 처리 후 바로 삭제
    pendingRequests.delete(url);
  }

  return originalFetch.apply(this, args);
};

// React Query의 mutation 함수 추적 (더 정확한 방법)
function trackReactQueryMutations() {
  // React Query의 useMutation을 찾아서 래핑
  const reactQueryModules = Object.keys(window).filter(
    (key) =>
      key.includes("react") || key.includes("query") || key.includes("tanstack")
  );

  // 실제 프로젝트의 ajax 모듈 추적 시도
  setTimeout(() => {
    // require나 import된 모듈들을 찾기
    const moduleKeys = Object.keys(window).filter(
      (key) =>
        key.includes("ajax") || key.includes("util") || key.includes("remote")
    );

    // window 객체에서 ajax 관련 함수 찾기
    for (const key in window) {
      if (
        typeof window[key] === "function" &&
        (key.includes("ajax") || key.includes("get") || key.includes("post"))
      ) {
        // 발견된 ajax 함수를 monkey patch
        if (key.includes("ajax") && window[key].get) {
          const originalGet = window[key].get;
          window[key].get = function (...args) {
            if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
              const key = getElementKey(lastClickedElement);

              if (!apiLogs.has(key)) apiLogs.set(key, []);
              apiLogs.get(key).push({
                method: "GET",
                url: args[0] || "unknown",
                timestamp: Date.now(),
              });
            }
            return originalGet.apply(this, args);
          };
        }

        if (key.includes("ajax") && window[key].post) {
          const originalPost = window[key].post;
          window[key].post = function (...args) {
            if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
              const key = getElementKey(lastClickedElement);

              if (!apiLogs.has(key)) apiLogs.set(key, []);
              apiLogs.get(key).push({
                method: "POST",
                url: args[0] || "unknown",
                timestamp: Date.now(),
              });
            }
            return originalPost.apply(this, args);
          };
        }
      }
    }
  }, 1000);

  // React Query mutation 함수 직접 추적
  setTimeout(() => {
    // React Query의 mutation 함수들을 찾아서 래핑
    const reactQueryKeys = Object.keys(window).filter(
      (key) =>
        key.includes("react") ||
        key.includes("query") ||
        key.includes("tanstack")
    );

    // React Query의 mutation 함수를 찾아서 래핑
    for (const key of reactQueryKeys) {
      if (window[key] && typeof window[key] === "object") {
        // mutation 함수들을 찾아서 래핑
        const mutationKeys = Object.keys(window[key]).filter(
          (k) => k.includes("mutate") || k.includes("mutation")
        );

        for (const mutationKey of mutationKeys) {
          if (
            window[key][mutationKey] &&
            typeof window[key][mutationKey] === "function"
          ) {
            const originalMutation = window[key][mutationKey];
            window[key][mutationKey] = function (...args) {
              if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
                const elementKey = getElementKey(lastClickedElement);

                if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
                apiLogs.get(elementKey).push({
                  method: "MUTATION", // React Query는 일반적으로 POST
                  url: mutationKey,
                  timestamp: Date.now(),
                });
              }
              return originalMutation.apply(this, args);
            };
          }
        }
      }
    }
  }, 2000);

  // React Query의 useMutation 훅을 직접 추적
  setTimeout(() => {
    // React Query의 useMutation을 찾아서 래핑
    const reactQueryHooks = Object.keys(window).filter(
      (key) => key.includes("useMutation") || key.includes("useQuery")
    );

    // window 객체에서 React Query 훅 찾기
    for (const key in window) {
      if (typeof window[key] === "function" && key.includes("useMutation")) {
        const originalUseMutation = window[key];
        window[key] = function (...args) {
          const result = originalUseMutation.apply(this, args);

          // mutation 함수를 래핑
          if (result && result.mutate) {
            const originalMutate = result.mutate;
            result.mutate = function (...mutateArgs) {
              if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
                const elementKey = getElementKey(lastClickedElement);

                if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
                apiLogs.get(elementKey).push({
                  method: "POST", // React Query mutation은 일반적으로 POST
                  url: "React Query Mutation",
                  timestamp: Date.now(),
                });
              }
              return originalMutate.apply(this, mutateArgs);
            };
          }

          return result;
        };
      }
    }
  }, 3000);
}

// 마우스 위치 추적
window.addEventListener("mousemove", (e) => {
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
});

// 툴팁 DOM 생성 및 스타일 개선
function createTooltip() {
  // 기존 툴팁이 있다면 제거
  const existingTooltip = document.getElementById("api-click-tooltip");
  if (existingTooltip) {
    existingTooltip.remove();
  }

  const tooltip = document.createElement("div");
  tooltip.id = "api-click-tooltip";
  tooltip.style.cssText = `
    position: fixed;
    background: rgba(0, 0, 0, 0.8);
    color: #fff;
    padding: 12px 16px;
    border-radius: 8px;
    font-size: 17px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    z-index: 999999;
    display: none;
    max-width: 550px;
    word-wrap: break-word;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.1);
    pointer-events: auto;
  `;

  document.body.appendChild(tooltip);
  return tooltip;
}

// 툴팁 생성
const tooltip = createTooltip();
let tooltipHideTimer = null;

// 클릭 이벤트 리스너 개선
document.body.addEventListener("click", (e) => {
  const element = e.target;
  const key = getElementKey(element);
  let pollCount = 0;
  const maxPoll = 8; // 8회(약 200ms)
  const pollInterval = 25; // 25ms 간격

  function tryShowTooltip() {
    const updatedApis = apiLogs.get(key);
    let realApiCalls = [];
    if (updatedApis && updatedApis.length > 0) {
      realApiCalls = updatedApis.filter(
        (api) => api.method !== "DOM_MUTATION" && api.url !== "UI 업데이트 감지"
      );
    }
    if (realApiCalls.length > 0) {
      showTooltip(e.clientX, e.clientY, realApiCalls);
    } else if (pollCount < maxPoll) {
      pollCount++;
      setTimeout(tryShowTooltip, pollInterval);
    } else {
      // 부모 요소들도 확인해보기
      let parent = element.parentElement;
      let foundApis = null;
      while (parent && parent !== document.body) {
        const parentKey = getElementKey(parent);
        const parentApis = apiLogs.get(parentKey);
        if (parentApis && parentApis.length > 0) {
          const realParentApiCalls = parentApis.filter(
            (api) =>
              api.method !== "DOM_MUTATION" && api.url !== "UI 업데이트 감지"
          );
          if (realParentApiCalls.length > 0) {
            foundApis = realParentApiCalls;
            break;
          }
        }
        parent = parent.parentElement;
      }
      if (foundApis) {
        showTooltip(e.clientX, e.clientY, foundApis);
      } else {
        hideTooltip();
      }
    }
  }
  tryShowTooltip();
});

// 툴팁 표시 함수 개선
function showTooltip(x, y, apis) {
  // 화면 경계 체크
  const tooltipWidth = 550;
  const tooltipHeight = 300;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;

  let left = x + 10;
  let top = y + 10;

  // 오른쪽 경계 체크
  if (left + tooltipWidth > windowWidth) {
    left = x - tooltipWidth - 10;
  }

  // 아래쪽 경계 체크
  if (top + tooltipHeight > windowHeight) {
    top = y - tooltipHeight - 10;
  }

  // 최소값 보장
  left = Math.max(10, left);
  top = Math.max(10, top);

  tooltip.style.display = "block";
  tooltip.style.left = left + "px";
  tooltip.style.top = top + "px";

  // 실제 API 호출만 필터링 (DOM_MUTATION 제외)
  const realApiCalls = apis.filter(
    (api) => api.method !== "DOM_MUTATION" && api.url !== "UI 업데이트 감지"
  );

  // 도메인 제거 함수
  function stripDomain(url) {
    try {
      const u = new URL(url, window.location.origin);
      return u.pathname + u.search + u.hash;
    } catch {
      // 이미 상대경로면 그대로
      return url;
    }
  }

  const apiList = realApiCalls
    .map((api, index) => {
      const time = new Date(api.timestamp).toLocaleTimeString();
      const methodColor =
        api.method === "POST"
          ? "#FF6B6B"
          : api.method === "GET"
          ? "#4ECDC4"
          : api.method === "PUT"
          ? "#FFA500"
          : api.method === "DELETE"
          ? "#FF4757"
          : api.method === "MUTATION"
          ? "#9B59B6"
          : "#4CAF50";
      const shortUrl = stripDomain(api.url);
      // 메서드 표시 제거
      return `
        <div style="display:flex;align-items:center;gap:6px;">
          <span>${
            index + 1
          }. <span style=\"word-break:break-all;\">${shortUrl}</span></span>
          <button class="api-copy-btn" data-api-url="${encodeURIComponent(
            api.url
          )}" style="margin-left:2px;padding:2px 7px;font-size:13px;border-radius:4px;border:none;background:#333;color:#4ECDC4;cursor:pointer;">복사</button>
        </div>
        <small style="color: #ccc;">${time}</small>
      `;
    })
    .join("<br/><br/>");

  tooltip.innerHTML = `
    <div style="margin-bottom: 8px; font-weight: bold; color: #4CAF50; font-size: 17px;">
      🔗 API 호출 정보 (${realApiCalls.length}개)
    </div>
    ${apiList}
  `;

  // 복사 버튼에 이벤트 리스너 동적 부착 (재귀/무한루프 방지)
  tooltip.querySelectorAll(".api-copy-btn").forEach((btn) => {
    btn.onclick = null; // 기존 onclick 제거 (중첩 방지)
    btn.onclick = function (event) {
      event.stopPropagation();
      const apiUrl = decodeURIComponent(btn.getAttribute("data-api-url"));
      navigator.clipboard.writeText(apiUrl).then(() => {
        // 기존 피드백 메시지 제거
        const oldMsg = document.getElementById("api-copy-feedback");
        if (oldMsg) oldMsg.remove();
        // 피드백 메시지 추가
        const msg = document.createElement("div");
        msg.id = "api-copy-feedback";
        msg.style.cssText = "color:#4ECDC4;font-size:13px;margin-top:6px;";
        msg.innerText = "복사됨!";
        tooltip.appendChild(msg);
        setTimeout(() => {
          msg.remove();
        }, 1000);
      });
    };
  });

  // 기존 타이머가 있으면 해제 후 새로 설정
  if (tooltipHideTimer) clearTimeout(tooltipHideTimer);
  tooltipHideTimer = setTimeout(() => {
    hideTooltip();
  }, 20000);
}

// 툴팁 숨김 함수
function hideTooltip() {
  tooltip.style.display = "none";
}

// ESC 키로 툴팁 숨김
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    hideTooltip();
  }
});

// 요소 키 생성 함수 개선
function getElementKey(el) {
  if (!el) return null;

  // 더 구체적인 식별자 생성
  const tagName = el.tagName || "";
  const className = el.className || "";
  const id = el.id || "";
  const textContent = el.textContent?.slice(0, 50) || "";

  // 클릭 가능한 요소인지 확인
  const isClickable =
    el.onclick ||
    el.getAttribute("onclick") ||
    el.getAttribute("role") === "button" ||
    tagName === "BUTTON" ||
    tagName === "A" ||
    className.includes("btn") ||
    className.includes("button");

  const key = `${tagName}_${className}_${id}_${
    isClickable ? "clickable" : "non-clickable"
  }_${textContent.replace(/\s+/g, "_")}`;
  return key;
}

// pendingRequests를 수동으로 정리하는 전역 함수
window.cleanupPendingRequests = () => {
  cleanupPendingRequests();
};

// pendingRequests를 완전히 비우는 전역 함수
window.clearAllPendingRequests = () => {
  pendingRequests.clear();
};

// 클릭 이벤트와 API 호출을 연결하는 방법
let lastClickedElement = null;
let clickTimestamp = 0;

// 클릭 시점을 기록
document.addEventListener("click", (e) => {
  lastClickedElement = e.target;
  clickTimestamp = Date.now();
});

// 엔터키 감지 추가
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    // 현재 포커스된 요소를 클릭한 요소로 설정
    lastClickedElement = document.activeElement;
    clickTimestamp = Date.now();
  }
});

// Performance API로 네트워크 요청 추적 (HTTP 메서드 정보 개선)
function trackPerformanceAPI() {
  const observer = new PerformanceObserver((list) => {
    list.getEntries().forEach((entry) => {
      // API 호출만 필터링 (HTML, CSS, JS, 이미지 등 제외)
      const isApiCall =
        entry.name.includes("/api/") ||
        entry.name.includes("/rest/") ||
        entry.name.includes("/graphql") ||
        entry.name.includes("ajax") ||
        (entry.name.includes("http") &&
          !entry.name.match(
            /\.(css|js|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot)$/
          ));

      if (
        entry.entryType === "resource" &&
        isApiCall &&
        lastClickedElement &&
        Date.now() - clickTimestamp < 2000
      ) {
        const key = getElementKey(lastClickedElement);

        // pendingRequests에서 HTTP 메서드 찾기
        let method = getPendingRequestMethod(entry.name) || "GET";

        // URL 패턴으로 메서드 추정 (pendingRequests에 없는 경우)
        if (!getPendingRequestMethod(entry.name)) {
          if (entry.name.includes("create") || entry.name.includes("add")) {
            method = "POST";
          } else if (
            entry.name.includes("update") ||
            entry.name.includes("edit")
          ) {
            method = "PUT";
          } else if (
            entry.name.includes("delete") ||
            entry.name.includes("remove")
          ) {
            method = "DELETE";
          } else {
            method = "GET";
          }
        }

        if (!apiLogs.has(key)) apiLogs.set(key, []);
        apiLogs.get(key).push({
          method,
          url: entry.name,
          timestamp: Date.now(),
        });

        // 사용된 요청은 Map에서 제거
        pendingRequests.delete(entry.name);
      }
    });
  });

  observer.observe({ entryTypes: ["resource"] });
}

// 네트워크 요청 감지 (Performance API 사용)
function trackNetworkRequests() {
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const [url, options] = args;
    const method = options?.method || "GET";

    // 요청 URL과 메서드를 매핑에 저장
    addPendingRequest(url, method);

    if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
      const key = getElementKey(lastClickedElement);
      if (!apiLogs.has(key)) apiLogs.set(key, []);
      apiLogs.get(key).push({
        method,
        url,
        timestamp: Date.now(),
      });

      // 요청 처리 후 바로 삭제
      pendingRequests.delete(url);
    }

    return originalFetch.apply(this, args);
  };
}

// React Query의 mutation을 더 정확하게 감지하는 함수
function trackReactQueryMutationsAdvanced() {
  // React Query의 mutation 함수들을 찾아서 래핑
  setTimeout(() => {
    // React Query의 mutation 함수들을 찾기
    const reactQueryKeys = Object.keys(window).filter(
      (key) =>
        key.includes("react") ||
        key.includes("query") ||
        key.includes("tanstack")
    );

    // React Query의 mutation 함수를 찾아서 래핑
    for (const key of reactQueryKeys) {
      if (window[key] && typeof window[key] === "object") {
        // mutation 함수들을 찾아서 래핑
        const mutationKeys = Object.keys(window[key]).filter(
          (k) => k.includes("mutate") || k.includes("mutation")
        );

        for (const mutationKey of mutationKeys) {
          if (
            window[key][mutationKey] &&
            typeof window[key][mutationKey] === "function"
          ) {
            const originalMutation = window[key][mutationKey];
            window[key][mutationKey] = function (...args) {
              if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
                const elementKey = getElementKey(lastClickedElement);

                if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
                apiLogs.get(elementKey).push({
                  method: "POST", // React Query Mutation은 일반적으로 POST
                  url: "React Query Mutation",
                  timestamp: Date.now(),
                });
              }
              return originalMutation.apply(this, args);
            };
          }
        }
      }
    }
  }, 4000);

  // React Query의 useMutation 훅을 직접 추적 (더 정확한 방법)
  setTimeout(() => {
    // React Query의 useMutation을 찾아서 래핑
    const reactQueryHooks = Object.keys(window).filter(
      (key) => key.includes("useMutation") || key.includes("useQuery")
    );

    // window 객체에서 React Query 훅 찾기
    for (const key in window) {
      if (typeof window[key] === "function" && key.includes("useMutation")) {
        const originalUseMutation = window[key];
        window[key] = function (...args) {
          const result = originalUseMutation.apply(this, args);

          // mutation 함수를 래핑
          if (result && result.mutate) {
            const originalMutate = result.mutate;
            result.mutate = function (...mutateArgs) {
              if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
                const elementKey = getElementKey(lastClickedElement);

                if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
                apiLogs.get(elementKey).push({
                  method: "POST", // React Query mutation은 일반적으로 POST
                  url: "React Query Mutation",
                  timestamp: Date.now(),
                });
              }
              return originalMutate.apply(this, mutateArgs);
            };
          }

          return result;
        };
      }
    }
  }, 5000);

  // React Query의 mutation을 즉시 감지하는 방법
  setTimeout(() => {
    // React Query의 mutation 함수를 찾아서 래핑
    const reactQueryKeys = Object.keys(window).filter(
      (key) =>
        key.includes("react") ||
        key.includes("query") ||
        key.includes("tanstack")
    );

    // React Query의 mutation 함수를 찾아서 래핑
    for (const key of reactQueryKeys) {
      if (window[key] && typeof window[key] === "object") {
        // mutation 함수들을 찾아서 래핑
        const mutationKeys = Object.keys(window[key]).filter(
          (k) => k.includes("mutate") || k.includes("mutation")
        );

        for (const mutationKey of mutationKeys) {
          if (
            window[key][mutationKey] &&
            typeof window[key][mutationKey] === "function"
          ) {
            const originalMutation = window[key][mutationKey];
            window[key][mutationKey] = function (...args) {
              if (lastClickedElement && Date.now() - clickTimestamp < 2000) {
                const elementKey = getElementKey(lastClickedElement);

                if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
                apiLogs.get(elementKey).push({
                  method: "POST", // React Query mutation은 일반적으로 POST
                  url: "React Query Mutation",
                  timestamp: Date.now(),
                });
              }
              return originalMutation.apply(this, args);
            };
          }
        }
      }
    }
  }, 1000);
}

// 페이지 로드 시 초기화

// 모든 추적 기능 시작
trackNetworkRequests();
trackPerformanceAPI();
trackReactQueryMutations();
trackReactQueryMutationsAdvanced();

// fetch/axios/XMLHttpRequest monkey patch를 주기적으로 감시하고, 원본이면 다시 패치
function ensureMonkeyPatch() {
  // fetch
  if (window.fetch && !window.fetch.__apiTrackerPatched) {
    const originalFetch = window.fetch;
    const patchedFetch = async function (...args) {
      const [url, options] = args;
      let method = (options?.method || "GET").toUpperCase();
      addPendingRequest(url, method);
      let element = lastClickedElement || document.activeElement;
      if (!element || element === document.body) {
        element = document.elementFromPoint(lastMouseX, lastMouseY);
      }
      if (element && lastClickedElement && Date.now() - clickTimestamp < 2000) {
        const key = getElementKey(element);
        if (!apiLogs.has(key)) apiLogs.set(key, []);
        apiLogs.get(key).push({ method, url, timestamp: Date.now() });
        pendingRequests.delete(url);
      }
      return originalFetch.apply(this, args);
    };
    patchedFetch.__apiTrackerPatched = true;
    window.fetch = patchedFetch;
  }
  // axios
  if (window.axios && !window.axios.__apiTrackerPatched) {
    const originalAxiosRequest = window.axios.request;
    window.axios.request = function (config) {
      const method = (config.method || "GET").toUpperCase();
      addPendingRequest(config.url, method);
      let element = lastClickedElement || document.activeElement;
      if (!element || element === document.body) {
        element = document.elementFromPoint(lastMouseX, lastMouseY);
      }
      if (element && lastClickedElement && Date.now() - clickTimestamp < 2000) {
        const key = getElementKey(element);
        if (!apiLogs.has(key)) apiLogs.set(key, []);
        apiLogs
          .get(key)
          .push({ method, url: config.url, timestamp: Date.now() });
        pendingRequests.delete(config.url);
      }
      return originalAxiosRequest.apply(this, arguments);
    };
    window.axios.__apiTrackerPatched = true;
  }
  // XMLHttpRequest
  if (window.XMLHttpRequest && !window.XMLHttpRequest.__apiTrackerPatched) {
    const OriginalXHR = window.XMLHttpRequest;
    function PatchedXHR() {
      const xhr = new OriginalXHR();
      let method = "GET";
      let url = "";
      let elementKey = null;
      const origOpen = xhr.open;
      xhr.open = function (m, u, ...rest) {
        method = (m || "GET").toUpperCase();
        url = u;
        addPendingRequest(url, method);
        let element = lastClickedElement || document.activeElement;
        if (!element || element === document.body) {
          element = document.elementFromPoint(lastMouseX, lastMouseY);
        }
        elementKey = element ? getElementKey(element) : null;
        return origOpen.apply(this, [m, u, ...rest]);
      };
      const origSend = xhr.send;
      xhr.send = function (...args) {
        if (
          elementKey &&
          lastClickedElement &&
          Date.now() - clickTimestamp < 2000
        ) {
          if (!apiLogs.has(elementKey)) apiLogs.set(elementKey, []);
          apiLogs.get(elementKey).push({ method, url, timestamp: Date.now() });
          pendingRequests.delete(url);
        }
        return origSend.apply(this, args);
      };
      return xhr;
    }
    PatchedXHR.__apiTrackerPatched = true;
    window.XMLHttpRequest = PatchedXHR;
  }
}
setInterval(ensureMonkeyPatch, 1000); // 1초마다 감시 및 재패치
