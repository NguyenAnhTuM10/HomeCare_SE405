/** Cổng công khai module people: tên, publicId, ảnh và quan hệ của người dùng. */
export { PeopleModule, PeopleDirectoryService, socialImagePath } from './people-directory.service';
export { PeopleWorkerModule } from './people-cache.listener';
export { publicName, relationOf } from './people-policy';
