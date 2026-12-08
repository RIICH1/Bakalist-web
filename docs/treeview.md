# Treeview - BakaList (todos los archivos)

> Solo nombres de archivos/carpetas. Generado desde el repo (git). No incluye `mihon-main/` (gitignored, fork de referencia).

```
Bakalist/
├── .github
│   ├── android-overrides
│   │   ├── AndroidManifest.xml
│   │   └── file_paths.xml
│   └── workflows
│       └── android-ci.yml
├── android-native
│   ├── app
│   │   ├── schemas
│   │   │   └── com.riich1.bakalist.core.data.local.BakalistDatabase
│   │   │       ├── 1.json
│   │   │       ├── 2.json
│   │   │       ├── 3.json
│   │   │       ├── 4.json
│   │   │       ├── 5.json
│   │   │       ├── 6.json
│   │   │       ├── 7.json
│   │   │       └── 8.json
│   │   ├── src
│   │   │   ├── androidTest
│   │   │   │   └── java
│   │   │   │       └── com
│   │   │   │           └── riich1
│   │   │   │               └── bakalist
│   │   │   │                   └── presentation
│   │   │   │                       ├── auth
│   │   │   │                       │   └── LoginScreenTest.kt
│   │   │   │                       ├── mylist
│   │   │   │                       │   └── MyListScreenTest.kt
│   │   │   │                       ├── ranking
│   │   │   │                       │   └── RankingScreenTest.kt
│   │   │   │                       ├── releases
│   │   │   │                       │   └── ReleasesScreenTest.kt
│   │   │   │                       └── search
│   │   │   │                           └── SearchScreenTest.kt
│   │   │   ├── main
│   │   │   │   ├── java
│   │   │   │   │   ├── com
│   │   │   │   │   │   └── riich1
│   │   │   │   │   │       └── bakalist
│   │   │   │   │   │           ├── core
│   │   │   │   │   │           │   ├── data
│   │   │   │   │   │           │   │   ├── cache
│   │   │   │   │   │           │   │   │   └── CacheManager.kt
│   │   │   │   │   │           │   │   ├── extension
│   │   │   │   │   │           │   │   │   ├── DelegateLastClassLoaderCompat.kt
│   │   │   │   │   │           │   │   │   ├── ExtensionInstaller.kt
│   │   │   │   │   │           │   │   │   ├── ExtensionLoader.kt
│   │   │   │   │   │           │   │   │   └── ExtensionManager.kt
│   │   │   │   │   │           │   │   ├── local
│   │   │   │   │   │           │   │   │   ├── dao
│   │   │   │   │   │           │   │   │   │   ├── AchievementDao.kt
│   │   │   │   │   │           │   │   │   │   ├── ActiveMonsterDao.kt
│   │   │   │   │   │           │   │   │   │   ├── CategoryDao.kt
│   │   │   │   │   │           │   │   │   │   ├── CompletedDungeonDao.kt
│   │   │   │   │   │           │   │   │   │   ├── GenreStatDao.kt
│   │   │   │   │   │           │   │   │   │   ├── ListEntryDao.kt
│   │   │   │   │   │           │   │   │   │   ├── PendingActionDao.kt
│   │   │   │   │   │           │   │   │   │   ├── ReleaseDao.kt
│   │   │   │   │   │           │   │   │   │   ├── RpgStateDao.kt
│   │   │   │   │   │           │   │   │   │   ├── SeriesDao.kt
│   │   │   │   │   │           │   │   │   │   ├── UnlockedClassDao.kt
│   │   │   │   │   │           │   │   │   │   ├── UnlockedTagDao.kt
│   │   │   │   │   │           │   │   │   │   ├── UserDao.kt
│   │   │   │   │   │           │   │   │   │   └── UserListDao.kt
│   │   │   │   │   │           │   │   │   ├── entity
│   │   │   │   │   │           │   │   │   │   ├── Achievement.kt
│   │   │   │   │   │           │   │   │   │   ├── ActiveMonster.kt
│   │   │   │   │   │           │   │   │   │   ├── Category.kt
│   │   │   │   │   │           │   │   │   │   ├── CompletedDungeon.kt
│   │   │   │   │   │           │   │   │   │   ├── GenreStat.kt
│   │   │   │   │   │           │   │   │   │   ├── ListEntry.kt
│   │   │   │   │   │           │   │   │   │   ├── PendingAction.kt
│   │   │   │   │   │           │   │   │   │   ├── Release.kt
│   │   │   │   │   │           │   │   │   │   ├── RpgState.kt
│   │   │   │   │   │           │   │   │   │   ├── Series.kt
│   │   │   │   │   │           │   │   │   │   ├── UnlockedClass.kt
│   │   │   │   │   │           │   │   │   │   ├── UnlockedTag.kt
│   │   │   │   │   │           │   │   │   │   ├── User.kt
│   │   │   │   │   │           │   │   │   │   └── UserList.kt
│   │   │   │   │   │           │   │   │   ├── migrations
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_1_2.kt
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_2_3.kt
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_3_4.kt
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_4_5.kt
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_5_6.kt
│   │   │   │   │   │           │   │   │   │   ├── MIGRATION_6_7.kt
│   │   │   │   │   │           │   │   │   │   └── MIGRATION_7_8.kt
│   │   │   │   │   │           │   │   │   ├── BakalistDatabase.kt
│   │   │   │   │   │           │   │   │   └── DatabaseModule.kt
│   │   │   │   │   │           │   │   ├── mapper
│   │   │   │   │   │           │   │   │   └── Mappers.kt
│   │   │   │   │   │           │   │   ├── remote
│   │   │   │   │   │           │   │   │   ├── api
│   │   │   │   │   │           │   │   │   │   └── MangaUpdatesApi.kt
│   │   │   │   │   │           │   │   │   ├── auth
│   │   │   │   │   │           │   │   │   │   ├── AuthAuthenticator.kt
│   │   │   │   │   │           │   │   │   │   ├── AuthInterceptor.kt
│   │   │   │   │   │           │   │   │   │   ├── AuthStateBus.kt
│   │   │   │   │   │           │   │   │   │   └── TokenStore.kt
│   │   │   │   │   │           │   │   │   ├── dto
│   │   │   │   │   │           │   │   │   │   ├── AuthDto.kt
│   │   │   │   │   │           │   │   │   │   ├── FlexibleStringSerializer.kt
│   │   │   │   │   │           │   │   │   │   ├── ListDto.kt
│   │   │   │   │   │           │   │   │   │   ├── ReleaseDto.kt
│   │   │   │   │   │           │   │   │   │   └── SeriesDto.kt
│   │   │   │   │   │           │   │   │   ├── keiyoushi
│   │   │   │   │   │           │   │   │   │   ├── ExtensionInfo.kt
│   │   │   │   │   │           │   │   │   │   ├── KeiyoushiRepo.kt
│   │   │   │   │   │           │   │   │   │   └── ProtoReader.kt
│   │   │   │   │   │           │   │   │   └── NetworkModule.kt
│   │   │   │   │   │           │   │   ├── repository
│   │   │   │   │   │           │   │   │   ├── AuthRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── ListsRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── RankingRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── ReaderRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── ReleasesRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── RepositoryModule.kt
│   │   │   │   │   │           │   │   │   ├── RPGRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   ├── SeriesRepositoryImpl.kt
│   │   │   │   │   │           │   │   │   └── SourceRepositoryImpl.kt
│   │   │   │   │   │           │   │   ├── settings
│   │   │   │   │   │           │   │   │   ├── AccountSettings.kt
│   │   │   │   │   │           │   │   │   ├── AccountSettingsRepository.kt
│   │   │   │   │   │           │   │   │   ├── AccountSettingsSource.kt
│   │   │   │   │   │           │   │   │   ├── SensitiveFilterHelper.kt
│   │   │   │   │   │           │   │   │   └── SettingsFilter.kt
│   │   │   │   │   │           │   │   └── sync
│   │   │   │   │   │           │   │       ├── OutboxDrainerImpl.kt
│   │   │   │   │   │           │   │       ├── OutboxScheduler.kt
│   │   │   │   │   │           │   │       ├── RefreshWorker.kt
│   │   │   │   │   │           │   │       ├── SyncModule.kt
│   │   │   │   │   │           │   │       └── SyncWorker.kt
│   │   │   │   │   │           │   └── domain
│   │   │   │   │   │           │       ├── backup
│   │   │   │   │   │           │       │   ├── BackupSchema.kt
│   │   │   │   │   │           │       │   └── BackupSerializer.kt
│   │   │   │   │   │           │       ├── event
│   │   │   │   │   │           │       │   ├── ReadingEvent.kt
│   │   │   │   │   │           │       │   └── ReadingEventBus.kt
│   │   │   │   │   │           │       ├── model
│   │   │   │   │   │           │       │   ├── Chapter.kt
│   │   │   │   │   │           │       │   ├── ChapterPage.kt
│   │   │   │   │   │           │       │   ├── ListEntryWithCover.kt
│   │   │   │   │   │           │       │   ├── Manga.kt
│   │   │   │   │   │           │       │   ├── MyListItem.kt
│   │   │   │   │   │           │       │   ├── RankingItem.kt
│   │   │   │   │   │           │       │   ├── ReleaseWithCover.kt
│   │   │   │   │   │           │       │   ├── SeriesDetail.kt
│   │   │   │   │   │           │       │   └── Source.kt
│   │   │   │   │   │           │       ├── repository
│   │   │   │   │   │           │       │   ├── AuthRepository.kt
│   │   │   │   │   │           │       │   ├── ListsRepository.kt
│   │   │   │   │   │           │       │   ├── RankingRepository.kt
│   │   │   │   │   │           │       │   ├── ReaderRepository.kt
│   │   │   │   │   │           │       │   ├── ReleasesRepository.kt
│   │   │   │   │   │           │       │   ├── RPGRepository.kt
│   │   │   │   │   │           │       │   ├── SeriesRepository.kt
│   │   │   │   │   │           │       │   └── SourceRepository.kt
│   │   │   │   │   │           │       ├── rpg
│   │   │   │   │   │           │       │   ├── AchievementDef.kt
│   │   │   │   │   │           │       │   ├── CombatCalculator.kt
│   │   │   │   │   │           │       │   ├── EmergentClass.kt
│   │   │   │   │   │           │       │   ├── Genres.kt
│   │   │   │   │   │           │       │   ├── GenreStage.kt
│   │   │   │   │   │           │       │   ├── RPGCalculations.kt
│   │   │   │   │   │           │       │   ├── RPGEvaluator.kt
│   │   │   │   │   │           │       │   └── ThemedDungeon.kt
│   │   │   │   │   │           │       ├── sync
│   │   │   │   │   │           │       │   ├── OutboxDeadLetterBus.kt
│   │   │   │   │   │           │       │   ├── OutboxDrainer.kt
│   │   │   │   │   │           │       │   ├── PendingActionPayload.kt
│   │   │   │   │   │           │       │   └── PendingActionType.kt
│   │   │   │   │   │           │       ├── usecase
│   │   │   │   │   │           │       │   ├── AddToListUseCase.kt
│   │   │   │   │   │           │       │   ├── AddToListUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── BackfillRpgUseCase.kt
│   │   │   │   │   │           │       │   ├── DomainModule.kt
│   │   │   │   │   │           │       │   ├── GetListsUseCase.kt
│   │   │   │   │   │           │       │   ├── GetListsUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── GetRankingUseCase.kt
│   │   │   │   │   │           │       │   ├── GetRankingUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── GetReleasesUseCase.kt
│   │   │   │   │   │           │       │   ├── GetReleasesUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── LoginUseCase.kt
│   │   │   │   │   │           │       │   ├── LoginUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── ProcessReadingUseCase.kt
│   │   │   │   │   │           │       │   ├── SearchSeriesUseCase.kt
│   │   │   │   │   │           │       │   ├── SearchSeriesUseCaseImpl.kt
│   │   │   │   │   │           │       │   ├── StartCombatUseCase.kt
│   │   │   │   │   │           │       │   ├── SyncReadingProgressUseCase.kt
│   │   │   │   │   │           │       │   ├── UpdateChapterUseCase.kt
│   │   │   │   │   │           │       │   └── UpdateChapterUseCaseImpl.kt
│   │   │   │   │   │           │       └── util
│   │   │   │   │   │           │           └── TimeProvider.kt
│   │   │   │   │   │           ├── di
│   │   │   │   │   │           │   └── AppModule.kt
│   │   │   │   │   │           ├── navigation
│   │   │   │   │   │           │   ├── AuthGate.kt
│   │   │   │   │   │           │   ├── BakalistApp.kt
│   │   │   │   │   │           │   └── Destinations.kt
│   │   │   │   │   │           ├── presentation
│   │   │   │   │   │           │   ├── account
│   │   │   │   │   │           │   │   ├── AccountScreen.kt
│   │   │   │   │   │           │   │   └── AccountViewModel.kt
│   │   │   │   │   │           │   ├── agenda
│   │   │   │   │   │           │   │   ├── AgendaScreen.kt
│   │   │   │   │   │           │   │   ├── AgendaUiState.kt
│   │   │   │   │   │           │   │   └── AgendaViewModel.kt
│   │   │   │   │   │           │   ├── auth
│   │   │   │   │   │           │   │   ├── AuthUiState.kt
│   │   │   │   │   │           │   │   ├── AuthViewModel.kt
│   │   │   │   │   │           │   │   └── LoginScreen.kt
│   │   │   │   │   │           │   ├── components
│   │   │   │   │   │           │   │   ├── CoverCard.kt
│   │   │   │   │   │           │   │   ├── GenreFilterChip.kt
│   │   │   │   │   │           │   │   ├── ListEntryRow.kt
│   │   │   │   │   │           │   │   ├── RelativeTime.kt
│   │   │   │   │   │           │   │   ├── ReleaseRow.kt
│   │   │   │   │   │           │   │   ├── SearchBar.kt
│   │   │   │   │   │           │   │   └── SeriesResultRow.kt
│   │   │   │   │   │           │   ├── detail
│   │   │   │   │   │           │   │   ├── SeriesDetailScreen.kt
│   │   │   │   │   │           │   │   ├── SeriesDetailUiState.kt
│   │   │   │   │   │           │   │   └── SeriesDetailViewModel.kt
│   │   │   │   │   │           │   ├── explore
│   │   │   │   │   │           │   │   ├── ExploreItem.kt
│   │   │   │   │   │           │   │   ├── ExploreScreen.kt
│   │   │   │   │   │           │   │   ├── ExploreUiState.kt
│   │   │   │   │   │           │   │   └── ExploreViewModel.kt
│   │   │   │   │   │           │   ├── mylist
│   │   │   │   │   │           │   │   ├── MyListItemRow.kt
│   │   │   │   │   │           │   │   ├── MyListScreen.kt
│   │   │   │   │   │           │   │   ├── MyListUiState.kt
│   │   │   │   │   │           │   │   └── MyListViewModel.kt
│   │   │   │   │   │           │   ├── ranking
│   │   │   │   │   │           │   │   ├── RankingItemRow.kt
│   │   │   │   │   │           │   │   ├── RankingScreen.kt
│   │   │   │   │   │           │   │   ├── RankingUiState.kt
│   │   │   │   │   │           │   │   └── RankingViewModel.kt
│   │   │   │   │   │           │   ├── reader
│   │   │   │   │   │           │   │   ├── components
│   │   │   │   │   │           │   │   │   ├── LongStripReader.kt
│   │   │   │   │   │           │   │   │   └── PagedRtlReader.kt
│   │   │   │   │   │           │   │   ├── ReaderScreen.kt
│   │   │   │   │   │           │   │   ├── ReaderUiState.kt
│   │   │   │   │   │           │   │   └── ReaderViewModel.kt
│   │   │   │   │   │           │   ├── releases
│   │   │   │   │   │           │   │   ├── ReleasesScreen.kt
│   │   │   │   │   │           │   │   ├── ReleasesUiState.kt
│   │   │   │   │   │           │   │   └── ReleasesViewModel.kt
│   │   │   │   │   │           │   ├── rpg
│   │   │   │   │   │           │   │   ├── combat
│   │   │   │   │   │           │   │   │   ├── CombatScreen.kt
│   │   │   │   │   │           │   │   │   ├── CombatUiState.kt
│   │   │   │   │   │           │   │   │   └── CombatViewModel.kt
│   │   │   │   │   │           │   │   ├── components
│   │   │   │   │   │           │   │   │   ├── AchievementCard.kt
│   │   │   │   │   │           │   │   │   ├── ClassCard.kt
│   │   │   │   │   │           │   │   │   └── GenreRadar.kt
│   │   │   │   │   │           │   │   ├── RPGScreen.kt
│   │   │   │   │   │           │   │   ├── RPGUiState.kt
│   │   │   │   │   │           │   │   └── RPGViewModel.kt
│   │   │   │   │   │           │   ├── search
│   │   │   │   │   │           │   │   ├── SearchScreen.kt
│   │   │   │   │   │           │   │   ├── SearchUiState.kt
│   │   │   │   │   │           │   │   └── SearchViewModel.kt
│   │   │   │   │   │           │   ├── sources
│   │   │   │   │   │           │   │   ├── SourceSearchScreen.kt
│   │   │   │   │   │           │   │   ├── SourceSearchViewModel.kt
│   │   │   │   │   │           │   │   ├── SourcesScreen.kt
│   │   │   │   │   │           │   │   ├── SourcesUiState.kt
│   │   │   │   │   │           │   │   └── SourcesViewModel.kt
│   │   │   │   │   │           │   ├── NotificationPermission.kt
│   │   │   │   │   │           │   └── PresentationModule.kt
│   │   │   │   │   │           ├── ui
│   │   │   │   │   │           │   └── theme
│   │   │   │   │   │           │       ├── Color.kt
│   │   │   │   │   │           │       ├── Theme.kt
│   │   │   │   │   │           │       └── Type.kt
│   │   │   │   │   │           ├── BakalistApp.kt
│   │   │   │   │   │           └── MainActivity.kt
│   │   │   │   │   └── eu
│   │   │   │   │       └── kanade
│   │   │   │   │           └── tachiyomi
│   │   │   │   │               └── source
│   │   │   │   │                   ├── model
│   │   │   │   │                   │   ├── Filter.kt
│   │   │   │   │                   │   ├── FilterList.kt
│   │   │   │   │                   │   ├── MangasPage.kt
│   │   │   │   │                   │   ├── Page.kt
│   │   │   │   │                   │   ├── SChapter.kt
│   │   │   │   │                   │   ├── SChapterImpl.kt
│   │   │   │   │                   │   ├── SManga.kt
│   │   │   │   │                   │   ├── SMangaImpl.kt
│   │   │   │   │                   │   ├── SMangaUpdate.kt
│   │   │   │   │                   │   └── UpdateStrategy.kt
│   │   │   │   │                   ├── online
│   │   │   │   │                   │   └── HttpSource.kt
│   │   │   │   │                   ├── CatalogueSource.kt
│   │   │   │   │                   ├── Source.kt
│   │   │   │   │                   └── SourceFactory.kt
│   │   │   │   ├── res
│   │   │   │   │   ├── drawable
│   │   │   │   │   │   └── ic_launcher_foreground.xml
│   │   │   │   │   ├── mipmap-anydpi-v26
│   │   │   │   │   │   ├── ic_launcher.xml
│   │   │   │   │   │   └── ic_launcher_round.xml
│   │   │   │   │   └── values
│   │   │   │   │       ├── colors.xml
│   │   │   │   │       ├── strings.xml
│   │   │   │   │       └── themes.xml
│   │   │   │   └── AndroidManifest.xml
│   │   │   └── test
│   │   │       ├── assets
│   │   │       │   └── com.riich1.bakalist.core.data.local.BakalistDatabase
│   │   │       │       ├── 1.json
│   │   │       │       ├── 2.json
│   │   │       │       └── 3.json
│   │   │       └── java
│   │   │           └── com
│   │   │               └── riich1
│   │   │                   └── bakalist
│   │   │                       ├── core
│   │   │                       │   ├── data
│   │   │                       │   │   ├── extension
│   │   │                       │   │   │   ├── ExtensionLoaderTest.kt
│   │   │                       │   │   │   └── ExtensionManagerTest.kt
│   │   │                       │   │   ├── local
│   │   │                       │   │   │   ├── MigrationTest.kt
│   │   │                       │   │   │   ├── RoomDaoTest.kt
│   │   │                       │   │   │   └── RpgDaoTest.kt
│   │   │                       │   │   ├── remote
│   │   │                       │   │   │   └── keiyoushi
│   │   │                       │   │   │       └── KeiyoushiRepoTest.kt
│   │   │                       │   │   ├── repository
│   │   │                       │   │   │   ├── RPGRepositoryImplTest.kt
│   │   │                       │   │   │   └── SeriesLinkTest.kt
│   │   │                       │   │   ├── settings
│   │   │                       │   │   │   └── SensitiveFilterHelperTest.kt
│   │   │                       │   │   ├── AuthNetworkTest.kt
│   │   │                       │   │   ├── FakePendingActionDao.kt
│   │   │                       │   │   ├── MapperTest.kt
│   │   │                       │   │   ├── OutboxDrainerImplTest.kt
│   │   │                       │   │   ├── OutboxSchedulerTest.kt
│   │   │                       │   │   ├── RepositoryImplTest.kt
│   │   │                       │   │   ├── SyncWorkerTest.kt
│   │   │                       │   │   └── TestSupport.kt
│   │   │                       │   └── domain
│   │   │                       │       ├── backup
│   │   │                       │       │   └── BackupTest.kt
│   │   │                       │       ├── rpg
│   │   │                       │       │   ├── CombatCalculatorTest.kt
│   │   │                       │       │   ├── RPGCalculationsTest.kt
│   │   │                       │       │   └── RPGEvaluatorTest.kt
│   │   │                       │       ├── SyncProgressTest.kt
│   │   │                       │       └── UseCaseTest.kt
│   │   │                       ├── presentation
│   │   │                       │   ├── agenda
│   │   │                       │   │   └── AgendaViewModelTest.kt
│   │   │                       │   ├── auth
│   │   │                       │   │   └── AuthViewModelTest.kt
│   │   │                       │   ├── components
│   │   │                       │   │   └── SeriesResultRowTest.kt
│   │   │                       │   ├── detail
│   │   │                       │   │   └── SeriesDetailViewModelTest.kt
│   │   │                       │   ├── explore
│   │   │                       │   │   └── ExploreViewModelTest.kt
│   │   │                       │   ├── mylist
│   │   │                       │   │   └── MyListViewModelTest.kt
│   │   │                       │   ├── ranking
│   │   │                       │   │   └── RankingViewModelTest.kt
│   │   │                       │   ├── reader
│   │   │                       │   │   ├── LongStripReaderTest.kt
│   │   │                       │   │   ├── PagedRtlReaderTest.kt
│   │   │                       │   │   └── ReaderViewModelTest.kt
│   │   │                       │   ├── releases
│   │   │                       │   │   ├── ReleasesScreenTest.kt
│   │   │                       │   │   └── ReleasesViewModelTest.kt
│   │   │                       │   ├── rpg
│   │   │                       │   │   ├── combat
│   │   │                       │   │   │   ├── CombatScreenTest.kt
│   │   │                       │   │   │   └── CombatViewModelTest.kt
│   │   │                       │   │   ├── GenreRadarTest.kt
│   │   │                       │   │   ├── RPGScreenTest.kt
│   │   │                       │   │   ├── RPGViewModelTest.kt
│   │   │                       │   │   └── RpgWiringTest.kt
│   │   │                       │   ├── search
│   │   │                       │   │   └── SearchViewModelTest.kt
│   │   │                       │   └── sources
│   │   │                       │       ├── SourceSearchScreenTest.kt
│   │   │                       │       ├── SourcesScreenTest.kt
│   │   │                       │       └── SourcesViewModelTest.kt
│   │   │                       ├── BuildConfigTest.kt
│   │   │                       └── SmokeTest.kt
│   │   ├── build.gradle.kts
│   │   └── proguard-rules.pro
│   ├── gradle
│   │   ├── wrapper
│   │   │   ├── gradle-wrapper.jar
│   │   │   └── gradle-wrapper.properties
│   │   └── libs.versions.toml
│   ├── .gitignore
│   ├── build.gradle.kts
│   ├── gradle.properties
│   ├── gradlew
│   ├── gradlew.bat
│   ├── PROGRESS.md
│   ├── README.md
│   └── settings.gradle.kts
├── docs
│   └── audit.md
├── .env.example
├── .gitattributes
└── .gitignore
```
