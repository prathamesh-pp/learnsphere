// Some restricted Windows environments return ENOMEM from libuv's account
// lookup even though USERNAME and USERPROFILE are available. tsx calls
// os.userInfo() during startup, so preserve its API with process environment
// data only when the native lookup fails.
const os = require("node:os");
const nativeUserInfo = os.userInfo.bind(os);

os.userInfo = (options) => {
  try {
    return nativeUserInfo(options);
  } catch (error) {
    if (error?.syscall !== "uv_os_get_passwd" || error?.code !== "ERR_SYSTEM_ERROR") throw error;
    const username = process.env.USERNAME || process.env.USER || "unknown";
    const homedir = process.env.USERPROFILE || os.homedir();
    return { username, uid: -1, gid: -1, shell: null, homedir };
  }
};
