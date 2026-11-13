/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package com.xpn.xwiki.script.homepage;

import java.util.Collections;
import java.util.List;

import javax.inject.Inject;
import javax.inject.Named;
import javax.inject.Provider;
import javax.inject.Singleton;

import org.xwiki.component.annotation.Component;
import org.xwiki.script.service.ScriptService;

import com.xpn.xwiki.XWikiContext;
import com.xpn.xwiki.XWikiException;
import com.xpn.xwiki.web.UserHomePageHelper;

/**
 * Script service used by the {@code HomePage.Settings} page to let users choose their own default home page.
 * <p>
 * The page itself is authored by an administrator, so it runs with programming rights and can save the preference in
 * the user profile (the {@code XWiki} space is usually locked down for regular users).
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component
@Named("userhomepage")
@Singleton
public class UserHomePageScriptService implements ScriptService
{
    @Inject
    private Provider<XWikiContext> contextProvider;

    /**
     * @return the page stored in the profile of the current user, or an empty string
     */
    public String getHomePage()
    {
        try {
            return UserHomePageHelper.getUserHomePage(getContext());
        } catch (XWikiException e) {
            return "";
        }
    }

    /**
     * @return the page the current user would be sent to when opening the home page, or an empty string
     */
    public String getEffectiveHomePage()
    {
        try {
            return UserHomePageHelper.getEffectiveHomePage(getContext());
        } catch (XWikiException e) {
            return "";
        }
    }

    /**
     * @return the pages users are allowed to choose from; empty when there is no restriction
     */
    public List<String> getAllowedPages()
    {
        try {
            return UserHomePageHelper.getAllowedPages(getContext());
        } catch (XWikiException e) {
            return Collections.emptyList();
        }
    }

    /**
     * @param page the page reference entered by the user
     * @return {@code null} when the page can be used, an error message otherwise
     */
    public String validate(String page)
    {
        try {
            return UserHomePageHelper.validate(getContext(), page);
        } catch (XWikiException e) {
            return "无法校验页面，请稍后再试。";
        }
    }

    /**
     * @param page the page reference entered by the user
     * @return the full name of the page, or {@code null} when the reference is invalid
     */
    public String normalize(String page)
    {
        try {
            return UserHomePageHelper.normalize(getContext(), page);
        } catch (XWikiException e) {
            return null;
        }
    }

    private XWikiContext getContext()
    {
        return this.contextProvider.get();
    }
}
