<template>
  <div
    class="videoLayout"
    :class="{
      isLoading: isLoading && !isPlaylistDragging,
      useTheatreMode: useTheatreMode && (!isLoading || isPlaylistDragging),
      noSidebar: !theatrePossible
    }"
  >
    <ft-loader
      v-if="isLoading && !isPlaylistDragging"
      :fullscreen="true"
    />
    <div
      class="videoArea"
    >
      <div class="videoAreaMargin">
        <ft-loader
          v-if="isLoading && isPlaylistDragging"
          :fullscreen="true"
        />
        <ft-shaka-video-player
          v-if="!isLoading && !errorMessage"
          ref="player"
          :manifest-src="manifestSrc"
          :manifest-mime-type="manifestMimeType"
          :legacy-formats="legacyFormats"
          :start-time="startTimeSeconds"
          :captions="captions"
          :storyboard-src="videoStoryboardSrc"
          :format="activeFormat"
          :thumbnail="thumbnail"
          :video-id="videoId"
          :video-aid="videoAid"
          :cid="videoCid"
          :video-length-seconds="videoLengthSeconds"
          :audio-scan-stream="audioScanStream"
          :channel-id="channelId"
          :chapters="videoChapters"
          :current-chapter-index="videoCurrentChapterIndex"
          :chapters-src="chaptersSrc"
          :title="videoTitle"
          :theatre-possible="theatrePossible"
          :use-theatre-mode="useTheatreMode"
          :autoplay-possible="autoplayPossible"
          :autoplay-enabled="autoplayEnabled"
          :watching-playlist="watchingPlaylist"
          :start-in-fullscreen="startNextVideoInFullscreen"
          :start-in-fullwindow="startNextVideoInFullwindow"
          :start-in-pip="startNextVideoInPip"
          :current-playback-rate="currentPlaybackRate"
          :danmaku-items="danmakuItems"
          :danmaku-total-segments="danmakuTotalSegments"
          :danmaku-loaded-segments="danmakuLoadedSegments"
          class="videoPlayer"
          @error="handlePlayerError"
          @loaded="handleVideoLoaded"
          @timeupdate="updateCurrentChapter"
          @ended="handleVideoEnded"
          @toggle-theatre-mode="useTheatreMode = !useTheatreMode"
          @toggle-autoplay="toggleAutoplay"
          @playback-rate-updated="updatePlaybackRate"
          @skip-to-next="handleSkipToNext"
          @skip-to-prev="handleSkipToPrev"
          @request-danmaku-segment="handleRequestDanmakuSegment"
        />
        <div
          v-if="!isLoading && errorMessage"
          class="videoPlayer"
        >
          <img
            :src="thumbnail"
            class="videoThumbnail"
            :class="{ 'videoThumbnailBorder': thumbnailOnly }"
            alt=""
          >
          <div
            class="errorContainer"
          >
            <div
              class="errorWrapper"
            >
              <font-awesome-icon
                :icon="customErrorIcon || ['fas', 'exclamation-circle']"
                aria-hidden="true"
                class="errorIcon"
              />
              <p
                class="errorMessage"
              >
                {{ errorMessage }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div
      v-if="!thumbnailOnly"
      class="infoArea"
    >
      <watch-video-info
        v-if="!isLoading"
        :id="videoId"
        :page="currentPage"
        :title="videoTitle"
        :description="videoDescription"
        :channel-id="channelId"
        :channel-name="channelName"
        :channel-thumbnail="channelThumbnail"
        :published="videoPublished"
        :subscription-count-text="channelSubscriptionCountText"
        :like-count="videoLikeCount"
        :coin-count="videoCoinCount"
        :favorite-count="videoFavoriteCount"
        :danmaku-count="videoDanmakuCount"
        :view-count="videoViewCount"
        :get-timestamp="getTimestamp"
        :playlist-id="playlistId"
        :get-playlist-state="getPlaylistState"
        :length-seconds="videoLengthSeconds"
        :video-thumbnail="thumbnail"
        :in-user-playlist="!!selectedUserPlaylist"
        :can-save-watched-progress="canSaveWatchProgress"
        :has-legacy-formats="legacyFormats.length > 0"
        :video-sponsor-label="videoSponsorLabel"
        class="watchVideo"
        :class="{ theatreWatchVideo: useTheatreMode }"
        @change-format="handleFormatChange"
        @pause-player="pausePlayer"
        @save-watched-progress="handleWatchProgressManualSave"
        @reload-player="onManualReloadRequested"
      />
      <watch-video-chapters
        v-if="!hideChapters && !isLoading && videoChapters.length > 0"
        :chapters="videoChapters"
        :current-chapter-index="videoCurrentChapterIndex"
        :kind="videoChaptersKind"
        class="watchVideo"
        :class="{ theatreWatchVideo: useTheatreMode }"
        @timestamp-event="changeTimestamp"
      />
      <watch-video-description
        v-if="!isLoading && !hideVideoDescription"
        :description="videoDescription"
        :description-html="videoDescriptionHtml"
        :license="license"
        :tags="videoTags"
        class="watchVideo"
        :class="{ theatreWatchVideo: useTheatreMode }"
        @timestamp-event="changeTimestamp"
      />
      <CommentSection
        v-if="!isLoading && !hideComments"
        :id="videoId"
        :aid="videoAid"
        :channel-id="channelId"
        :channel-thumbnail="channelThumbnail"
        :channel-name="channelName"
        :video-player-ready="videoPlayerLoaded"
        class="watchVideo"
        :class="{ theatreWatchVideo: useTheatreMode }"
        @timestamp-event="changeTimestamp"
      />
    </div>
    <div
      class="sidebarArea"
    >
      <watch-video-playlist
        v-if="watchingPlaylist"
        v-show="!isLoading || isPlaylistDragging"
        ref="watchVideoPlaylist"
        :watch-view-loading="isLoading"
        :playlist-id="playlistId"
        :playlist-type="playlistType"
        :video-id="videoId"
        :page="currentPage"
        :playlist-item-id="playlistItemId"
        :virtual-playlist="virtualPlaylist"
        class="watchVideoSideBar watchVideoPlaylist"
        :class="{ theatrePlaylist: useTheatreMode }"
        @pause-player="pausePlayer"
        @dragging-change="isPlaylistDragging = $event"
      />
      <watch-video-recommendations
        v-if="!isLoading && !thumbnailOnly && !hideRecommendedVideos"
        :data="recommendedVideos"
        class="watchVideoSideBar watchVideoRecommendations"
        :class="{
          theatreRecommendations: useTheatreMode,
          watchVideoRecommendationsLowerCard: watchingPlaylist,
          watchVideoRecommendationsNoCard: !watchingPlaylist
        }"
        @pause-player="pausePlayer"
      />
    </div>
  </div>
</template>

<script src="./Watch.js" />
<style scoped src="./Watch.scss" lang="scss" />
