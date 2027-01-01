package com.yeongno.urimoim;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TripAlertsPlugin.class);
        // 다시 만들어진 화면(시스템이 앱을 정리한 뒤, 최근 앱에서 돌아올 때)에는 예전에 누른 알림의 인텐트가 또 온다. 새로 누른 것만 따른다.
        if (savedInstanceState != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) TripReminders.takeTap(getIntent());
        super.onCreate(savedInstanceState);
        // 내비게이션 바는 늘 투명: 그 자리의 색은 웹(탭바 · 화면 바탕)이 칠한다.
        // 기본값(auto)은 버튼 세 개짜리 내비게이션에 시스템의 반투명 막을 켜고, 테마나 방향이 바뀔 때마다 다시 켠다.
        // setNavigationBarContrastEnforced(false) 를 한 번 부르면 그때 덮이므로 스타일로 준다. 아이콘 밝기는 SystemBars 가 정한다.
        EdgeToEdge.enable(
            this,
            SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        );
        // 페이지가 그려지기 전에 흰 화면이 번쩍이지 않게
        if (getBridge() != null) getBridge().getWebView().setBackgroundColor(ContextCompat.getColor(this, R.color.app_bg));
    }
}
