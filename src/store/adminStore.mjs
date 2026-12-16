import { create } from 'zustand';
import { createAdminApi } from '../services/adminApi.mjs';

const defaults = { query: '', role: '', status: '', page: 1, pageSize: 10 };
const empty = { rows: [], total: 0, page: 1, pageCount: 1, start: 0 };
// Trạng thái trang chi tiết. Mỗi lần reset trả về object mới để không dùng chung mảng grants.
const emptyDetail = () => ({ id: null, account: null, credits: null, grants: [], policy: null, loading: false, errors: {} });

export function createAdminStore(request = fetch, wait = 300, apiUrl = import.meta.env?.VITE_BASE_URL_API, storage) {
  const adminApi = createAdminApi(request, apiUrl);
  const storageKey = `lumo-admin-token:${apiUrl?.trim().replace(/\/+$/, '') ?? ''}`;
  let version = 0;
  // Bộ đếm riêng cho chi tiết: tải chi tiết không được làm hỏng danh sách và ngược lại.
  let detailVersion = 0;
  // Phiên đang sở hữu dữ liệu chi tiết. Khác `get().session` nghĩa là dữ liệu phải bị xóa
  // trước khi dùng, kể cả khi session bị thay trực tiếp mà không qua clearSession.
  let detailSession = null;
  let timer;

  function storedToken(token) {
    try {
      const target = storage ?? globalThis.sessionStorage;
      if (token === undefined) return target?.getItem(storageKey);
      if (token === null) target?.removeItem(storageKey);
      else target?.setItem(storageKey, token);
    } catch {
      // Nếu trình duyệt chặn storage, phiên vẫn dùng được đến khi tải lại.
    }
  }

  return create((set, get) => {
    // Đổi phiên (login, xác minh token, đổi mật khẩu) là đổi chủ sở hữu dữ liệu chi tiết:
    // vô hiệu hóa request chi tiết đang chạy và xóa ngay dữ liệu của phiên trước.
    // Danh sách, bộ lọc và pending grant giữ nguyên như hợp đồng cũ.
    function setSession(session) {
      if (!session?.token) throw new Error('API quản trị chưa trả token đăng nhập');
      storedToken(session.token);
      resetDetail();
      set({ session });
    }

    function clearSession() {
      storedToken(null);
      clearTimeout(timer);
      version++;
      detailVersion++;
      detailSession = null;
      set({ session: null, result: empty, filters: defaults, selected: [], loading: false, listError: '', changing: false, pendingProGrants: {}, pendingCreditGrants: {}, accountDetail: emptyDetail() });
    }

    async function load() {
      clearTimeout(timer);
      const { session, filters } = get();
      if (!session || session.mustChangePassword) return;
      const current = ++version;
      set({ loading: true, listError: '' });
      try {
        const data = await adminApi.listUsers(filters, session.token);
        if (current !== version) return;
        const pageCount = Math.max(1, Math.ceil(data.total / data.limit));
        if (filters.page > pageCount) return get().goToPage(pageCount);
        set({ result: { rows: data.items, total: data.total, page: data.page, pageCount, start: (data.page - 1) * data.limit }, loading: false });
      } catch (error) {
        if (current !== version) return;
        if (error.status === 401) clearSession();
        else set({ listError: error.message, loading: false });
      }
    }

    function canChangeUsers() {
      const { session } = get();
      return !session?.mustChangePassword && (session?.role === 'owner' || session?.role === 'admin');
    }

    // Khối phụ được phép đọc theo vai trò + loại tài khoản. Dùng cho cả việc gọi API
    // và việc xóa dữ liệu cũ mà vai trò hiện tại không còn quyền xem.
    // provider chưa biết (undefined) được coi là tài khoản ứng dụng.
    function allowedBlocks(role, provider) {
      const mobile = provider !== 'web';
      return {
        credits: mobile && (role === 'owner' || role === 'admin'),
        grants: mobile && role === 'owner',
        policy: mobile && role === 'owner',
      };
    }

    // Xóa khối không được phép xem để dữ liệu của phiên trước không lộ sang phiên mới.
    // Lỗi của khối bị cấm xem cũng bỏ theo, để không còn cảnh báo của dữ liệu đã không được tải.
    function withoutForbiddenBlocks(detail, allowed) {
      const errors = { ...detail.errors };
      if (!allowed.credits) delete errors.credits;
      if (!allowed.grants) delete errors.grants;
      if (!allowed.policy) delete errors.policy;
      return {
        ...detail,
        credits: allowed.credits ? detail.credits : null,
        grants: allowed.grants ? detail.grants : [],
        policy: allowed.policy ? detail.policy : null,
        errors,
      };
    }

    // Xóa riêng dữ liệu chi tiết và vô hiệu hóa request chi tiết đang chạy.
    function resetDetail() {
      detailVersion++;
      detailSession = null;
      set({ accountDetail: emptyDetail() });
    }

    // Đọc một API phụ của trang chi tiết: lỗi được ghi riêng theo khối (credits/grants/policy)
    // để không che hồ sơ đã tải. Truyền promise đã tạo sẵn để các API chạy song song.
    async function loadDetailBlock(key, promise, isCurrent) {
      try {
        const data = await promise;
        if (!isCurrent()) return;
        // Đọc lại thành công thì xóa đúng lỗi của khối này (các khối khác giữ nguyên trạng thái).
        set((state) => {
          const errors = { ...state.accountDetail.errors };
          delete errors[key];
          return { accountDetail: { ...state.accountDetail, [key]: key === 'grants' ? data?.grants ?? [] : data, errors } };
        });
      } catch (error) {
        if (!isCurrent()) return;
        if (error.status === 401) return clearSession();
        set((state) => ({ accountDetail: { ...state.accountDetail, errors: { ...state.accountDetail.errors, [key]: { message: error.message, status: error.status ?? 0 } } } }));
      }
    }

    async function ownerMutation(send, firstPage = false) {
      const { session } = get();
      if (session?.role !== 'owner' || session.mustChangePassword) return;
      try {
        const data = await send(session.token);
        if (get().session !== session) return;
        if (firstPage) await get().goToPage(1);
        else await load();
        if (get().session === session) return data;
      } catch (error) {
        if (get().session !== session) return;
        if (error.status === 401) clearSession();
        throw error;
      }
    }

    async function settingsRequest(send, ownerOnly = true) {
      const { session } = get();
      if (!session || session.mustChangePassword || (session.role !== 'owner' && (ownerOnly || session.role !== 'admin'))) return;
      try {
        const data = await send(session.token, session.role);
        if (get().session === session) return data;
      } catch (error) {
        if (get().session !== session) return;
        if (error.status === 401) clearSession();
        throw error;
      }
    }

    return {
      session: null, checking: true, filters: defaults, result: empty, selected: [], loading: false, listError: '', changing: false, pendingProGrants: {}, pendingCreditGrants: {}, accountDetail: emptyDetail(),
      async restoreSession() {
        const token = storedToken();
        try {
          if (token) {
            const session = await adminApi.getSession(token);
            if (typeof session.username !== 'string') throw new Error('Phiên đăng nhập không hợp lệ');
            setSession({ ...session, token });
            return load();
          }
        } catch (error) {
          if (error.status === 401) clearSession();
        } finally {
          set({ checking: false });
        }
      },
      async login(username, password) {
        setSession(await adminApi.login(username, password));
        return load();
      },
      async logout() {
        const { session } = get();
        clearSession();
        if (!session) return;
        try { await adminApi.logout(session.token); } catch (error) { if (error.status !== 401) throw error; }
      },
      load,
      /**
       * Tải trang chi tiết theo ID (độc lập với danh sách đang lọc).
       * - Session khác phiên đã ghi dữ liệu, hoặc đổi ID: xóa dữ liệu cũ ngay
       *   (kể cả khối mà vai trò mới không được xem) để không lộ dữ liệu phiên trước.
       * - Cùng phiên, cùng ID: giữ dữ liệu và lỗi đã có, tải lại; mỗi khối tự xóa lỗi của mình
       *   khi đọc lại thành công (profile thất bại không được xóa lỗi của khối chưa đọc lại).
       * - Profile là bắt buộc; API phụ (credits/grants/policy) chạy song song sau profile.
       *   loading chỉ về false khi các API phụ đã xong (hoặc lỗi riêng của chúng đã ghi).
       *   UI phân biệt "đã có hồ sơ" bằng accountDetail.account, không dựa vào loading.
       */
      async loadAccountDetail(id) {
        const { session, accountDetail } = get();
        if (!session || session.mustChangePassword) return;
        // Dữ liệu chi tiết thuộc sở hữu của một phiên. So sánh với phiên đã ghi dữ liệu
        // (không chỉ object id) nên session bị thay trực tiếp cũng bị coi là phiên mới.
        const sessionChanged = detailSession !== session;
        const changedId = sessionChanged || accountDetail.id !== id;
        detailSession = session;
        const allowed = allowedBlocks(session.role, accountDetail.account?.provider);
        // Cùng ID: bỏ lỗi profile (sắp đọc lại) nhưng giữ lỗi của các khối phụ chưa được tải lại.
        // Nếu profile lỗi tiếp thì các khối đó vẫn hiện "chưa đọc được", không bị trình bày
        // như dữ liệu rỗng hay chưa cấu hình.
        const otherErrors = { ...accountDetail.errors };
        delete otherErrors.profile;
        set({
          accountDetail: changedId
            ? { ...emptyDetail(), id, loading: true }
            : { ...withoutForbiddenBlocks({ ...accountDetail, errors: otherErrors }, allowed), loading: true },
        });
        // Hai điều kiện chống response cũ: bộ đếm riêng của chi tiết và chính object session.
        const current = ++detailVersion;
        const isCurrent = () => current === detailVersion && get().session === session;

        let account;
        try {
          const data = await adminApi.getUser(id, session.token);
          if (!isCurrent()) return;
          account = data.account;
          // Ghi profile ngay để UI render được, nhưng vẫn giữ loading cho tới khi API phụ xong.
          // Tài khoản web (hoặc vai trò không đủ quyền) không mang khối phụ nào.
          const profileBlocks = allowedBlocks(session.role, account?.provider);
          set((state) => ({ accountDetail: { ...withoutForbiddenBlocks({ ...state.accountDetail, account }, profileBlocks), loading: true } }));
        } catch (error) {
          if (!isCurrent()) return;
          if (error.status === 401) return clearSession();
          // 400/404 nghĩa là tài khoản không còn xem được: bỏ dữ liệu cũ, không gọi API phụ.
          const removed = error.status === 400 || error.status === 404;
          set({
            accountDetail: {
              ...get().accountDetail,
              ...(removed ? { account: null, credits: null, grants: [], policy: null } : {}),
              loading: false,
              errors: { ...get().accountDetail.errors, profile: { message: error.message, status: error.status ?? 0 } },
            },
          });
          return;
        }

        // Chỉ gọi API phụ mà vai trò hiện tại được phép; tài khoản web chỉ có hồ sơ.
        const own = allowedBlocks(session.role, account?.provider);
        const tasks = [];
        if (own.credits) tasks.push(loadDetailBlock('credits', adminApi.getCredits(id, session.token), isCurrent));
        if (own.grants) tasks.push(loadDetailBlock('grants', adminApi.getProGrants(id, session.token), isCurrent));
        if (own.policy) tasks.push(loadDetailBlock('policy', adminApi.getCreditPolicy(session.token), isCurrent));
        await Promise.all(tasks);
        if (!isCurrent()) return;
        set((state) => ({ accountDetail: { ...state.accountDetail, loading: false } }));
      },
      clearAccountDetail() { resetDetail(); },
      update(key, value) {
        version++;
        clearTimeout(timer);
        set({ filters: { ...get().filters, page: 1, [key]: value }, selected: [], loading: true, listError: '' });
        if (key === 'query') timer = setTimeout(load, wait);
        else return load();
      },
      reset() { set({ filters: defaults, selected: [] }); return load(); },
      goToPage(page) { set({ filters: { ...get().filters, page } }); return load(); },
      toggleRows(ids, checked) {
        if (!canChangeUsers()) return;
        set(({ selected }) => ({ selected: checked ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id)) }));
      },
      async changePassword(password) {
        const { session } = get();
        if (!session?.mustChangePassword) return;
        try {
          const nextSession = await adminApi.changePassword(password, session.token);
          if (get().session !== session) return;
          setSession(nextSession);
          return load();
        } catch (error) {
          if (error.status === 401 && get().session === session) clearSession();
          throw error;
        }
      },
      getProGrants(id) {
        return settingsRequest((token) => adminApi.getProGrants(id, token));
      },
      getCreditPolicy() { return settingsRequest(token => adminApi.getCreditPolicy(token), false); },
      saveCreditPolicy(fields) { return settingsRequest(token => adminApi.saveCreditPolicy(fields, token)); },
      getCredits(id) { return settingsRequest(token => adminApi.getCredits(id, token), false); },
      async grantCredits(id, fields) {
        const session = get().session;
        if (session?.role !== 'owner' || session.mustChangePassword) return;
        const payload = get().pendingCreditGrants[id] ?? { ...fields, requestId: globalThis.crypto.randomUUID() };
        set({ pendingCreditGrants: { ...get().pendingCreditGrants, [id]: payload } });
        const clear = () => {
          if (get().session !== session) return;
          const pendingCreditGrants = { ...get().pendingCreditGrants };
          // Chỉ xóa đúng yêu cầu này. Response muộn (hoặc 4xx) của yêu cầu cũ không được
          // xóa pending của yêu cầu mới (requestId khác), nếu không lần cấp trùng sẽ không bị chặn.
          if (pendingCreditGrants[id]?.requestId !== payload.requestId) return;
          delete pendingCreditGrants[id];
          set({ pendingCreditGrants });
        };
        try {
          return await ownerMutation(async token => {
            const result = await adminApi.grantCredits(id, payload, token);
            clear();
            return result;
          });
        } catch (error) {
          if (error.status >= 400 && error.status < 500) clear();
          throw error;
        }
      },
      revokeCredits(id, grantId, reason) { return ownerMutation(token => adminApi.revokeCredits(id, grantId, reason, token)); },
      async grantPro(id, fields) {
        const { session } = get();
        if (session?.role !== 'owner' || session.mustChangePassword) return;
        const payload = get().pendingProGrants[id] ?? { ...fields, requestId: fields.requestId ?? globalThis.crypto.randomUUID() };
        set({ pendingProGrants: { ...get().pendingProGrants, [id]: payload } });
        const clearPending = () => {
          if (get().session !== session) return;
          const pendingProGrants = { ...get().pendingProGrants };
          // So requestId: response muộn/4xx của yêu cầu cũ không được xóa pending mới.
          if (pendingProGrants[id]?.requestId !== payload.requestId) return;
          delete pendingProGrants[id];
          set({ pendingProGrants });
        };
        try {
          return await ownerMutation(async (token) => {
            const data = await adminApi.grantPro(id, payload, token);
            clearPending();
            return data;
          });
        } catch (error) {
          if (error.status >= 400 && error.status < 500) clearPending();
          throw error;
        }
      },
      revokePro(id, grantId, reason) {
        return ownerMutation((token) => adminApi.revokePro(id, grantId, reason, token));
      },
      getBonusRules() {
        return settingsRequest((token) => adminApi.getBonusRules(token), false);
      },
      saveBonusRule(rule, fields) {
        return settingsRequest((token) => adminApi.saveBonusRule(rule, fields, token));
      },
      getQuotaAudit() {
        return settingsRequest((token) => adminApi.getQuotaAudit(token), false);
      },
      getQuotaUsage() {
        return settingsRequest((token) => adminApi.getQuotaUsage(token), false);
      },
      getQuotaPolicy() {
        return settingsRequest((token) => adminApi.getQuotaPolicy(token), false);
      },
      saveQuotaPolicy(policy) {
        return settingsRequest((token) => adminApi.saveQuotaPolicy(policy, token));
      },
      listModels() {
        return settingsRequest(async (token, role) => {
          const models = await adminApi.listModels(token);
          if (!Array.isArray(models)) throw new Error('Danh sách model không hợp lệ');
          return role === 'owner' ? models : models.map(({ apiKey: _key, ...model }) => model);
        }, false);
      },
      saveModel(id, { apiKey, ...fields }) {
        return settingsRequest(async (token) => {
          const key = apiKey?.trim();
          const data = await adminApi.saveModel(id, key ? { ...fields, apiKey: key } : fields, token);
          if (!data.ok || !data.model) throw new Error('Không lưu được model');
          return data.model;
        });
      },
      deleteModel(id) {
        return settingsRequest(async (token) => {
          const data = await adminApi.deleteModel(id, token);
          if (!data.ok) throw new Error('Không xóa được model');
          return data;
        });
      },
      startModelChecks(id) {
        return settingsRequest(token => adminApi.startModelChecks(id, token));
      },
      readModelChecks(id) {
        return settingsRequest(token => adminApi.readModelChecks(id, token), false);
      },
      verifyModel({ id, code, baseUrl }) {
        return settingsRequest(async (token) => {
          const data = await adminApi.verifyModel({ id, model: code, baseUrl }, token);
          if (!data.ok) throw new Error('Không kết nối được model');
          return data;
        });
      },
      changeWebAdmin(id, action, password) {
        return ownerMutation((token) => adminApi.changeWebAdmin(id, action, password, token));
      },
      createWebAccount(email, password, role) {
        return ownerMutation((token) => {
          if (role !== 'admin' && role !== 'viewer') throw new Error('Vai trò không hợp lệ');
          return adminApi.createWebAccount(email.trim(), password, role, token);
        }, true);
      },
      changeWebAccountRole(id, role) {
        return ownerMutation((token) => {
          if (role !== 'admin' && role !== 'viewer') throw new Error('Vai trò không hợp lệ');
          return adminApi.changeWebAccount(id, 'role', { role }, token);
        });
      },
      resetWebAccountPassword(id, password) {
        return ownerMutation((token) => adminApi.changeWebAccount(id, 'reset-password', { password }, token));
      },
      revokeWebAccount(id) {
        return ownerMutation((token) => adminApi.changeWebAccount(id, 'revoke', {}, token));
      },
      async changeStatus(account) {
        const { session, changing } = get();
        if (changing || account.provider === 'web' || !canChangeUsers()) return;
        set({ changing: true });
        try {
          const action = account.status === 'blocked' ? 'unblock' : 'block';
          await adminApi.changeUserStatus(account.id, action, session.token);
          if (get().session !== session) return;
          await load();
          return get().session === session;
        } catch (error) {
          if (get().session !== session) return;
          if (error.status === 401) clearSession();
          throw error;
        } finally {
          if (get().session === session) set({ changing: false });
        }
      },
    };
  });
}

export const useAdminStore = createAdminStore();
