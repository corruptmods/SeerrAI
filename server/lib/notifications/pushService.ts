import * as webPush from 'web-push';

/**
 * web-push's functions in one object. It is an ES module from version 4, and
 * a module's exports can't be stubbed in tests; this object's can.
 */
const pushService = {
  setVapidDetails: webPush.setVapidDetails,
  sendNotification: webPush.sendNotification,
  generateVAPIDKeys: webPush.generateVAPIDKeys,
};

export default pushService;
